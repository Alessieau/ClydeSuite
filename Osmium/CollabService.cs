using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace Osmium;

public sealed class CollabService : IDisposable
{
    private readonly Action<object> _notifyWeb;
    private TcpListener? _listener;
    private CancellationTokenSource? _cts;
    private ClientWebSocket? _clientWs;

    private string _roomPin = "";
    private string _linkedDocId = "";
    private string _latestDocJson = "{}";
    private string _myName = "Hôte";
    private string _defaultRole = "editor";
    private string _myRole = "editor";
    private bool _isHost;

    private sealed class PeerConn
    {
        public required string Id { get; init; }
        public required TcpClient Tcp { get; init; }
        public required NetworkStream Stream { get; init; }
        public SemaphoreSlim WriteLock { get; } = new(1, 1);
        public string Name { get; set; } = "Invité";
        public string Role { get; set; } = "editor";
        public bool Authenticated { get; set; }
    }

    private readonly ConcurrentDictionary<string, PeerConn> _peers = new();

    public CollabService(Action<object> notifyWeb)
    {
        _notifyWeb = notifyWeb;
    }

    public static string EncodeShareLink(string hostPortPin)
    {
        var b64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(hostPortPin))
            .TrimEnd('=').Replace('+', '-').Replace('/', '_');
        return $"osmium://join/{b64}";
    }

    public static string DecodeShareLink(string input)
    {
        var s = input.Trim();
        string? prefix = s.StartsWith("osmium://join/", StringComparison.OrdinalIgnoreCase)
            ? "osmium://join/"
            : (s.StartsWith("clydesuite://join/", StringComparison.OrdinalIgnoreCase) ? "clydesuite://join/" : null);
        if (prefix != null)
        {
            var token = s[prefix.Length..].Trim('/');
            token = token.Replace('-', '+').Replace('_', '/');
            switch (token.Length % 4)
            {
                case 2: token += "=="; break;
                case 3: token += "="; break;
            }
            return Encoding.UTF8.GetString(Convert.FromBase64String(token));
        }
        return s;
    }

    public void StartHost(string docId, string docJson, string userName, string defaultRole)
    {
        Stop();
        _isHost = true;
        _linkedDocId = docId;
        _latestDocJson = docJson;
        _myName = string.IsNullOrWhiteSpace(userName) ? "Hôte" : userName.Trim();
        _defaultRole = defaultRole == "viewer" ? "viewer" : "editor";
        _myRole = "editor";
        _roomPin = RandomNumberGenerator.GetInt32(1000, 9999).ToString();
        _cts = new CancellationTokenSource();

        _listener = new TcpListener(IPAddress.Any, 0);
        _listener.Start();
        int port = ((IPEndPoint)_listener.LocalEndpoint).Port;
        string lanIp = GetLocalLanIp();
        string lanLink = EncodeShareLink($"{lanIp}:{port}#{_roomPin}");
        string localLink = EncodeShareLink($"127.0.0.1:{port}#{_roomPin}");

        _notifyWeb(new
        {
            action = "collabStarted",
            role = "host",
            myRole = "editor",
            docId = _linkedDocId,
            inviteLink = lanLink,
            localLink,
            peers = GetPeerDtos()
        });

        _ = Task.Run(() => AcceptLoopAsync(_cts.Token));
    }

    public void SetDefaultRole(string role)
    {
        if (!_isHost) return;
        _defaultRole = role == "viewer" ? "viewer" : "editor";
    }

    public async Task SetPeerRoleAsync(string peerId, string role)
    {
        if (!_isHost || !_peers.TryGetValue(peerId, out var peer)) return;
        peer.Role = role == "viewer" ? "viewer" : "editor";
        await SendPeerTextAsync(peer, JsonSerializer.Serialize(new { type = "role", role = peer.Role }), CancellationToken.None);
        await BroadcastPeersListAsync();
    }

    public async Task KickPeerAsync(string peerId)
    {
        if (!_isHost || !_peers.TryRemove(peerId, out var peer)) return;
        try
        {
            await SendPeerTextAsync(peer, JsonSerializer.Serialize(new { type = "error", message = "Accès révoqué par l'hôte." }), CancellationToken.None);
            peer.Tcp.Close();
        }
        catch { }
        await BroadcastPeersListAsync();
    }

    public async Task JoinAsync(string inviteInput, string userName)
    {
        Stop();
        _isHost = false;
        _myName = string.IsNullOrWhiteSpace(userName) ? "Invité" : userName.Trim();
        _cts = new CancellationTokenSource();

        string decoded;
        try { decoded = DecodeShareLink(inviteInput); }
        catch
        {
            _notifyWeb(new { action = "collabError", message = "Lien d'invitation invalide." });
            return;
        }

        var parts = decoded.Split('#');
        if (parts.Length != 2)
        {
            _notifyWeb(new { action = "collabError", message = "Lien ou code invalide." });
            return;
        }
        string hostPort = parts[0];
        _roomPin = parts[1].Trim();

        _clientWs = new ClientWebSocket();
        try
        {
            await _clientWs.ConnectAsync(new Uri($"ws://{hostPort}/"), _cts.Token);
            var authMsg = JsonSerializer.Serialize(new { type = "auth", pin = _roomPin, name = _myName });
            await SendClientTextAsync(authMsg, _cts.Token);
            _ = Task.Run(() => ClientReadLoopAsync(_cts.Token));
        }
        catch (Exception ex)
        {
            Stop();
            _notifyWeb(new { action = "collabError", message = $"Connexion impossible : {ex.Message}" });
        }
    }

    public async Task BroadcastDocUpdateAsync(string docId, string docJson)
    {
        if (docId != _linkedDocId) return;
        if (!_isHost && _myRole != "editor") return; // Enforce viewer read-only locally too
        _latestDocJson = docJson;
        var payload = JsonSerializer.Serialize(new { type = "sync", docId, sender = _myName, doc = JsonDocument.Parse(docJson).RootElement });

        if (_isHost)
            await BroadcastToPeersAsync(payload, null);
        else if (_clientWs?.State == WebSocketState.Open && _cts != null)
            await SendClientTextAsync(payload, _cts.Token);
    }

    public void Stop()
    {
        try { _cts?.Cancel(); } catch { }
        try { _listener?.Stop(); } catch { }
        foreach (var p in _peers.Values)
        {
            try { p.Tcp.Close(); } catch { }
        }
        _peers.Clear();
        try { _clientWs?.Dispose(); } catch { }
        _clientWs = null;
        _listener = null;
        _linkedDocId = "";
        _isHost = false;
        _myRole = "editor";
    }

    private async Task AcceptLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested && _listener != null)
        {
            try
            {
                var tcp = await _listener.AcceptTcpClientAsync(ct);
                _ = Task.Run(() => HandlePeerAsync(tcp, ct), ct);
            }
            catch { break; }
        }
    }

    private async Task HandlePeerAsync(TcpClient tcp, CancellationToken ct)
    {
        string peerId = Guid.NewGuid().ToString("N")[..8];
        using var stream = tcp.GetStream();
        var peer = new PeerConn { Id = peerId, Tcp = tcp, Stream = stream };

        try
        {
            if (!await PerformWsHandshakeAsync(stream, ct)) return;
            _peers[peerId] = peer;

            while (!ct.IsCancellationRequested && tcp.Connected)
            {
                var msg = await ReadWsFrameAsync(stream, ct);
                if (msg == null) break;

                using var doc = JsonDocument.Parse(msg);
                var root = doc.RootElement;
                var type = root.TryGetProperty("type", out var tp) ? tp.GetString() : "";

                if (type == "auth")
                {
                    var pin = root.TryGetProperty("pin", out var pp) ? pp.GetString() : "";
                    var name = root.TryGetProperty("name", out var np) ? np.GetString() ?? "Invité" : "Invité";
                    if (pin != _roomPin)
                    {
                        await SendPeerTextAsync(peer, JsonSerializer.Serialize(new { type = "error", message = "Accès refusé (jeton invalide)." }), ct);
                        break;
                    }
                    peer.Authenticated = true;
                    peer.Name = name.Trim();
                    peer.Role = _defaultRole;

                    var initPayload = JsonSerializer.Serialize(new
                    {
                        type = "init",
                        docId = _linkedDocId,
                        myRole = peer.Role,
                        doc = JsonDocument.Parse(_latestDocJson).RootElement,
                        peers = GetPeerDtos()
                    });
                    await SendPeerTextAsync(peer, initPayload, ct);
                    await BroadcastPeersListAsync();
                }
                else if (type == "sync" && peer.Authenticated)
                {
                    // Server-side authorization check: viewers cannot push edits!
                    if (peer.Role != "editor") continue;

                    var docId = root.TryGetProperty("docId", out var dp) ? dp.GetString() : "";
                    if (docId != _linkedDocId) continue;
                    var docEl = root.GetProperty("doc");
                    _latestDocJson = docEl.GetRawText();

                    _notifyWeb(new { action = "collabRemoteSync", docId = _linkedDocId, sender = peer.Name, doc = docEl });
                    await BroadcastToPeersAsync(msg, peerId);
                }
            }
        }
        catch { /* Peer disconnected */ }
        finally
        {
            _peers.TryRemove(peerId, out _);
            if (peer.Authenticated) _ = BroadcastPeersListAsync();
        }
    }

    private async Task ClientReadLoopAsync(CancellationToken ct)
    {
        var buf = new byte[65536];
        try
        {
            while (!ct.IsCancellationRequested && _clientWs?.State == WebSocketState.Open)
            {
                using var ms = new MemoryStream();
                WebSocketReceiveResult res;
                do
                {
                    res = await _clientWs.ReceiveAsync(buf, ct);
                    if (res.MessageType == WebSocketMessageType.Close) return;
                    ms.Write(buf, 0, res.Count);
                } while (!res.EndOfMessage);

                var json = Encoding.UTF8.GetString(ms.ToArray());
                using var doc = JsonDocument.Parse(json);
                var root = doc.RootElement;
                var type = root.TryGetProperty("type", out var tp) ? tp.GetString() : "";

                if (type == "init")
                {
                    _linkedDocId = root.GetProperty("docId").GetString() ?? "";
                    _myRole = root.TryGetProperty("myRole", out var rp) ? rp.GetString() ?? "editor" : "editor";
                    var docEl = root.GetProperty("doc");
                    _latestDocJson = docEl.GetRawText();
                    var peers = JsonSerializer.Deserialize<object>(root.GetProperty("peers").GetRawText());
                    _notifyWeb(new { action = "collabJoined", docId = _linkedDocId, myRole = _myRole, doc = docEl, peers });
                }
                else if (type == "role")
                {
                    _myRole = root.GetProperty("role").GetString() ?? "viewer";
                    _notifyWeb(new { action = "collabMyRoleChanged", myRole = _myRole });
                }
                else if (type == "sync")
                {
                    var docId = root.GetProperty("docId").GetString() ?? "";
                    if (docId != _linkedDocId) continue;
                    var sender = root.GetProperty("sender").GetString() ?? "Collègue";
                    var docEl = root.GetProperty("doc");
                    _latestDocJson = docEl.GetRawText();
                    _notifyWeb(new { action = "collabRemoteSync", docId = _linkedDocId, sender, doc = docEl });
                }
                else if (type == "peers")
                {
                    var peers = JsonSerializer.Deserialize<object>(root.GetProperty("peers").GetRawText());
                    _notifyWeb(new { action = "collabPeers", peers });
                }
                else if (type == "error")
                {
                    _notifyWeb(new { action = "collabError", message = root.GetProperty("message").GetString() ?? "Erreur" });
                    Stop();
                    return;
                }
            }
        }
        catch { /* Disconnected */ }
        _notifyWeb(new { action = "collabDisconnected" });
    }

    private object[] GetPeerDtos() =>
        new object[] { new { id = "host", name = _myName, role = "host" } }
        .Concat(_peers.Values.Where(p => p.Authenticated).Select(p => (object)new { id = p.Id, name = p.Name, role = p.Role }))
        .ToArray();

    private async Task BroadcastPeersListAsync()
    {
        var peers = GetPeerDtos();
        _notifyWeb(new { action = "collabPeers", peers });
        await BroadcastToPeersAsync(JsonSerializer.Serialize(new { type = "peers", peers }), null);
    }

    private async Task BroadcastToPeersAsync(string text, string? excludeId)
    {
        foreach (var kv in _peers)
        {
            if (kv.Key == excludeId || !kv.Value.Authenticated) continue;
            await SendPeerTextAsync(kv.Value, text, CancellationToken.None);
        }
    }

    private async Task SendClientTextAsync(string text, CancellationToken ct)
    {
        if (_clientWs?.State != WebSocketState.Open) return;
        var bytes = Encoding.UTF8.GetBytes(text);
        await _clientWs.SendAsync(bytes, WebSocketMessageType.Text, true, ct);
    }

    private static async Task<bool> PerformWsHandshakeAsync(NetworkStream stream, CancellationToken ct)
    {
        var headerBuf = new List<byte>();
        var single = new byte[1];
        while (headerBuf.Count < 8192)
        {
            int n = await stream.ReadAsync(single, ct);
            if (n == 0) return false;
            headerBuf.Add(single[0]);
            int len = headerBuf.Count;
            if (len >= 4 && headerBuf[len - 4] == 13 && headerBuf[len - 3] == 10 && headerBuf[len - 2] == 13 && headerBuf[len - 1] == 10)
                break;
        }
        string req = Encoding.ASCII.GetString(headerBuf.ToArray());
        var keyLine = req.Split("\r\n").FirstOrDefault(l => l.StartsWith("Sec-WebSocket-Key:", StringComparison.OrdinalIgnoreCase));
        if (keyLine == null) return false;
        string wsKey = keyLine.Split(':', 2)[1].Trim();
        string accept = Convert.ToBase64String(SHA1.HashData(Encoding.ASCII.GetBytes(wsKey + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")));
        string resp = $"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n";
        await stream.WriteAsync(Encoding.ASCII.GetBytes(resp), ct);
        return true;
    }

    private static async Task<string?> ReadWsFrameAsync(NetworkStream stream, CancellationToken ct)
    {
        using var fullPayload = new MemoryStream();
        while (true)
        {
            var hdr = await ReadExactAsync(stream, 2, ct);
            if (hdr == null) return null;
            bool fin = (hdr[0] & 0x80) != 0;
            int opcode = hdr[0] & 0x0F;
            if (opcode == 8) return null;
            bool masked = (hdr[1] & 0x80) != 0;
            ulong len = (ulong)(hdr[1] & 0x7F);
            if (len == 126)
            {
                var b = await ReadExactAsync(stream, 2, ct);
                if (b == null) return null;
                len = (ulong)((b[0] << 8) | b[1]);
            }
            else if (len == 127)
            {
                var b = await ReadExactAsync(stream, 8, ct);
                if (b == null) return null;
                len = BitConverter.ToUInt64(b.Reverse().ToArray());
            }
            if (len > 16 * 1024 * 1024) return null;

            byte[]? mask = masked ? await ReadExactAsync(stream, 4, ct) : null;
            var data = len > 0 ? await ReadExactAsync(stream, (int)len, ct) : Array.Empty<byte>();
            if (data == null) return null;
            if (masked && mask != null)
                for (int i = 0; i < data.Length; i++) data[i] ^= mask[i % 4];

            if (opcode == 9)
            {
                await WriteWsFrameAsync(stream, 0x8A, data, ct);
                continue;
            }
            fullPayload.Write(data, 0, data.Length);
            if (fin) break;
        }
        return Encoding.UTF8.GetString(fullPayload.ToArray());
    }

    private static async Task SendPeerTextAsync(PeerConn peer, string text, CancellationToken ct)
    {
        var bytes = Encoding.UTF8.GetBytes(text);
        await peer.WriteLock.WaitAsync(ct);
        try { await WriteWsFrameAsync(peer.Stream, 0x81, bytes, ct); }
        catch { }
        finally { peer.WriteLock.Release(); }
    }

    private static async Task WriteWsFrameAsync(NetworkStream stream, byte firstByte, byte[] data, CancellationToken ct)
    {
        using var ms = new MemoryStream();
        ms.WriteByte(firstByte);
        if (data.Length < 126) ms.WriteByte((byte)data.Length);
        else if (data.Length <= 65535)
        {
            ms.WriteByte(126);
            ms.WriteByte((byte)(data.Length >> 8));
            ms.WriteByte((byte)(data.Length & 0xFF));
        }
        else
        {
            ms.WriteByte(127);
            var lb = BitConverter.GetBytes((ulong)data.Length).Reverse().ToArray();
            ms.Write(lb);
        }
        ms.Write(data);
        await stream.WriteAsync(ms.ToArray(), ct);
    }

    private static async Task<byte[]?> ReadExactAsync(NetworkStream stream, int count, CancellationToken ct)
    {
        var buf = new byte[count];
        int read = 0;
        while (read < count)
        {
            int n = await stream.ReadAsync(buf.AsMemory(read, count - read), ct);
            if (n == 0) return null;
            read += n;
        }
        return buf;
    }

    private static string GetLocalLanIp()
    {
        try
        {
            foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (ni.OperationalStatus != OperationalStatus.Up || ni.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                foreach (var ua in ni.GetIPProperties().UnicastAddresses)
                {
                    if (ua.Address.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(ua.Address))
                        return ua.Address.ToString();
                }
            }
        }
        catch { }
        return "127.0.0.1";
    }

    public void Dispose() => Stop();
}
