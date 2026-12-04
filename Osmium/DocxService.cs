using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Security;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Xml.Linq;

namespace Osmium;

public static class DocxService
{
    private static readonly XNamespace W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

    // --- Export HTML -> Valid Word .docx ---
    public static byte[] ExportDocx(string htmlContent, string orientation = "portrait")
    {
        bool isLandscape = orientation.StartsWith("landscape", StringComparison.OrdinalIgnoreCase);
        bool isSplit2 = string.Equals(orientation, "landscape-split", StringComparison.OrdinalIgnoreCase);
        var bodyXml = new StringBuilder();
        var sections = isSplit2
            ? Regex.Split(htmlContent ?? "", @"<div[^>]*class=""(?:osmium|clyde)-page-break""[^>]*>.*?</div>", RegexOptions.IgnoreCase | RegexOptions.Singleline)
            : new[] { htmlContent ?? "" };

        for (int sIdx = 0; sIdx < sections.Length; sIdx++)
        {
            var blocks = ExtractTopBlocks(sections[sIdx]);
            foreach (var block in blocks)
            {
                var tag = block.Tag;
                if (tag == "table")
                {
                    bodyXml.Append(BuildWordTable(block.InnerHtml));
                    continue;
                }
                if (tag == "hr")
                {
                    bodyXml.Append("<w:p><w:pPr><w:pBdr><w:bottom w:val=\"single\" w:sz=\"6\" w:space=\"1\" w:color=\"CCCCCC\"/></w:pBdr></w:pPr></w:p>");
                    continue;
                }
                if (tag == "ul" || tag == "ol")
                {
                    var lis = Regex.Matches(block.InnerHtml, @"<li[^>]*>(.*?)</li>", RegexOptions.Singleline | RegexOptions.IgnoreCase);
                    int idx = 1;
                    foreach (Match li in lis)
                    {
                        var prefix = tag == "ol" ? $"{idx++}. " : "• ";
                        bodyXml.Append("<w:p><w:pPr><w:ind w:left=\"420\"/></w:pPr>");
                        bodyXml.Append($"<w:r><w:t xml:space=\"preserve\">{SecurityElement.Escape(prefix)}</w:t></w:r>");
                        bodyXml.Append(BuildRuns(li.Groups[1].Value));
                        bodyXml.Append("</w:p>");
                    }
                    continue;
                }

                string pStyle = tag switch
                {
                    "h1" => "<w:pStyle w:val=\"Heading1\"/>",
                    "h2" => "<w:pStyle w:val=\"Heading2\"/>",
                    "h3" => "<w:pStyle w:val=\"Heading3\"/>",
                    "blockquote" => "<w:ind w:left=\"480\"/><w:pBdr><w:left w:val=\"single\" w:sz=\"12\" w:space=\"8\" w:color=\"7C6BFF\"/></w:pBdr>",
                    "pre" => "<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"F4F4F6\"/>",
                    _ => ""
                };

                bodyXml.Append("<w:p>");
                if (!string.IsNullOrEmpty(pStyle)) bodyXml.Append($"<w:pPr>{pStyle}</w:pPr>");
                bodyXml.Append(BuildRuns(block.InnerHtml, tag == "h1" ? 40 : tag == "h2" ? 30 : tag == "h3" ? 26 : 22, tag is "h1" or "h2" or "h3", tag == "pre"));
                bodyXml.Append("</w:p>");
            }

            if (isSplit2 && sIdx < sections.Length - 1)
                bodyXml.Append("<w:p><w:r><w:br w:type=\"column\"/></w:r></w:p>");
        }

        if (bodyXml.Length == 0) bodyXml.Append("<w:p/>");

        string sectPr = isSplit2
            ? "<w:sectPr><w:pgSz w:w=\"16838\" w:h=\"11906\" w:orient=\"landscape\"/><w:pgMar w:top=\"1134\" w:right=\"850\" w:bottom=\"1134\" w:left=\"850\"/><w:cols w:num=\"2\" w:space=\"680\" w:sep=\"1\"/></w:sectPr>"
            : isLandscape
                ? "<w:sectPr><w:pgSz w:w=\"16838\" w:h=\"11906\" w:orient=\"landscape\"/><w:pgMar w:top=\"1134\" w:right=\"1134\" w:bottom=\"1134\" w:left=\"1134\"/></w:sectPr>"
                : "<w:sectPr><w:pgSz w:w=\"11906\" w:h=\"16838\"/><w:pgMar w:top=\"1134\" w:right=\"1134\" w:bottom=\"1134\" w:left=\"1134\"/></w:sectPr>";

        string documentXml =
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>" +
            "<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\">" +
            "<w:body>" + bodyXml + sectPr + "</w:body></w:document>";

        string stylesXml =
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>" +
            "<w:styles xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\">" +
            "<w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/><w:pPr><w:spacing w:after=\"0\" w:line=\"276\" w:lineRule=\"auto\"/></w:pPr><w:rPr><w:rFonts w:ascii=\"Calibri\" w:hAnsi=\"Calibri\"/><w:sz w:val=\"22\"/></w:rPr></w:style>" +
            "<w:style w:type=\"paragraph\" w:styleId=\"Heading1\"><w:name w:val=\"heading 1\"/><w:basedOn w:val=\"Normal\"/><w:rPr><w:b/><w:sz w:val=\"40\"/></w:rPr></w:style>" +
            "<w:style w:type=\"paragraph\" w:styleId=\"Heading2\"><w:name w:val=\"heading 2\"/><w:basedOn w:val=\"Normal\"/><w:rPr><w:b/><w:sz w:val=\"30\"/></w:rPr></w:style>" +
            "<w:style w:type=\"paragraph\" w:styleId=\"Heading3\"><w:name w:val=\"heading 3\"/><w:basedOn w:val=\"Normal\"/><w:rPr><w:b/><w:sz w:val=\"26\"/></w:rPr></w:style>" +
            "</w:styles>";

        using var ms = new MemoryStream();
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, true))
        {
            WriteEntry(zip, "[Content_Types].xml",
                "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>" +
                "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">" +
                "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>" +
                "<Default Extension=\"xml\" ContentType=\"application/xml\"/>" +
                "<Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/>" +
                "<Override PartName=\"/word/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml\"/>" +
                "</Types>");
            WriteEntry(zip, "_rels/.rels",
                "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>" +
                "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">" +
                "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/>" +
                "</Relationships>");
            WriteEntry(zip, "word/_rels/document.xml.rels",
                "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>" +
                "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">" +
                "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/>" +
                "</Relationships>");
            WriteEntry(zip, "word/styles.xml", stylesXml);
            WriteEntry(zip, "word/document.xml", documentXml);
        }
        return ms.ToArray();
    }

    // --- Import Word .docx -> Clean HTML ---
    public static string ImportDocx(string filePath)
    {
        using var zip = ZipFile.OpenRead(filePath);
        var docEntry = zip.GetEntry("word/document.xml") ?? throw new InvalidDataException("Document Word invalide.");
        using var stream = docEntry.Open();
        var xdoc = XDocument.Load(stream);
        var body = xdoc.Root?.Element(W + "body");
        if (body == null) return "<p></p>";

        var sb = new StringBuilder();
        foreach (var el in body.Elements())
        {
            if (el.Name == W + "p")
            {
                var pStyle = el.Element(W + "pPr")?.Element(W + "pStyle")?.Attribute(W + "val")?.Value ?? "";
                string tag = pStyle.StartsWith("Heading1", StringComparison.OrdinalIgnoreCase) || pStyle == "1" ? "h1"
                    : pStyle.StartsWith("Heading2", StringComparison.OrdinalIgnoreCase) || pStyle == "2" ? "h2"
                    : pStyle.StartsWith("Heading3", StringComparison.OrdinalIgnoreCase) || pStyle == "3" ? "h3"
                    : "p";
                var inner = new StringBuilder();
                foreach (var r in el.Elements(W + "r"))
                {
                    var rPr = r.Element(W + "rPr");
                    bool b = rPr?.Element(W + "b") != null;
                    bool it = rPr?.Element(W + "i") != null;
                    bool u = rPr?.Element(W + "u") != null;
                    bool st = rPr?.Element(W + "strike") != null;
                    var va = rPr?.Element(W + "vertAlign")?.Attribute(W + "val")?.Value;
                    string txt = WebUtility.HtmlEncode(string.Concat(r.Elements(W + "t").Select(t => t.Value)));
                    if (r.Element(W + "tab") != null) txt += "&nbsp;&nbsp;&nbsp;&nbsp;";
                    if (string.IsNullOrEmpty(txt)) continue;
                    if (b) txt = $"<strong>{txt}</strong>";
                    if (it) txt = $"<em>{txt}</em>";
                    if (u) txt = $"<u>{txt}</u>";
                    if (st) txt = $"<s>{txt}</s>";
                    if (va == "subscript") txt = $"<sub>{txt}</sub>";
                    else if (va == "superscript") txt = $"<sup>{txt}</sup>";
                    inner.Append(txt);
                }
                sb.Append($"<{tag}>{(inner.Length > 0 ? inner.ToString() : "<br>")}</{tag}>");
            }
            else if (el.Name == W + "tbl")
            {
                sb.Append("<table><tbody>");
                foreach (var tr in el.Elements(W + "tr"))
                {
                    sb.Append("<tr>");
                    foreach (var tc in tr.Elements(W + "tc"))
                    {
                        var cellTxt = WebUtility.HtmlEncode(string.Join(" ", tc.Descendants(W + "t").Select(t => t.Value)));
                        sb.Append($"<td>{cellTxt}</td>");
                    }
                    sb.Append("</tr>");
                }
                sb.Append("</tbody></table>");
            }
        }
        return sb.Length > 0 ? sb.ToString() : "<p></p>";
    }

    // --- Export Slides JSON -> Valid PowerPoint .pptx ---
    public static byte[] ExportPptx(string slidesJson)
    {
        using var doc = JsonDocument.Parse(slidesJson);
        var slides = doc.RootElement.EnumerateArray().ToList();
        if (slides.Count == 0) slides = JsonDocument.Parse("[{\"title\":\"Présentation\",\"body\":\"\"}]").RootElement.EnumerateArray().ToList();

        using var ms = new MemoryStream();
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, true))
        {
            var sbTypes = new StringBuilder("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/ppt/presentation.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml\"/>");
            var sbPresRels = new StringBuilder("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">");
            var sbSldIds = new StringBuilder();

            for (int i = 0; i < slides.Count; i++)
            {
                int idx = i + 1;
                sbTypes.Append($"<Override PartName=\"/ppt/slides/slide{idx}.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.presentationml.slide+xml\"/>");
                sbPresRels.Append($"<Relationship Id=\"rId{idx}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide\" Target=\"slides/slide{idx}.xml\"/>");
                sbSldIds.Append($"<p:sldId id=\"{255 + idx}\" r:id=\"rId{idx}\"/>");

                var title = SecurityElement.Escape(slides[i].TryGetProperty("title", out var tp) ? tp.GetString() ?? "" : "");
                var body = SecurityElement.Escape(slides[i].TryGetProperty("body", out var bp) ? bp.GetString() ?? "" : "");

                string slideXml =
                    "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>" +
                    "<p:sld xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\">" +
                    "<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val=\"1C1C1A\"/></a:solidFill></p:bgPr></p:bg><p:spTree>" +
                    "<p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>" +
                    "<p:sp><p:nvSpPr><p:cNvPr id=\"2\" name=\"Titre\"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"685800\" y=\"685800\"/><a:ext cx=\"7772400\" cy=\"1371600\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr>" +
                    $"<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz=\"3600\" b=\"1\"><a:solidFill><a:srgbClr val=\"F2F0EB\"/></a:solidFill></a:rPr><a:t>{title}</a:t></a:r></a:p></p:txBody></p:sp>" +
                    "<p:sp><p:nvSpPr><p:cNvPr id=\"3\" name=\"Corps\"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"685800\" y=\"2194560\"/><a:ext cx=\"7772400\" cy=\"4114800\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr>" +
                    $"<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz=\"2000\"><a:solidFill><a:srgbClr val=\"A19F98\"/></a:solidFill></a:rPr><a:t>{body}</a:t></a:r></a:p></p:txBody></p:sp>" +
                    "</p:spTree></p:cSld></p:sld>";

                WriteEntry(zip, $"ppt/slides/slide{idx}.xml", slideXml);
            }

            sbTypes.Append("</Types>");
            sbPresRels.Append("</Relationships>");
            WriteEntry(zip, "[Content_Types].xml", sbTypes.ToString());
            WriteEntry(zip, "_rels/.rels", "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"ppt/presentation.xml\"/></Relationships>");
            WriteEntry(zip, "ppt/_rels/presentation.xml.rels", sbPresRels.ToString());
            WriteEntry(zip, "ppt/presentation.xml",
                "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>" +
                "<p:presentation xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\">" +
                $"<p:sldIdLst>{sbSldIds}</p:sldIdLst><p:sldSz cx=\"9144000\" cy=\"6858000\" type=\"screen4x3\"/><p:notesSz cx=\"6858000\" cy=\"9144000\"/></p:presentation>");
        }
        return ms.ToArray();
    }

    private static List<(string Tag, string InnerHtml)> ExtractTopBlocks(string html)
    {
        var list = new List<(string, string)>();
        var cleaned = Regex.Replace(html ?? "", @"<div[^>]*class=""(?:osmium|clyde)-page-break""[^>]*>.*?</div>", "", RegexOptions.IgnoreCase | RegexOptions.Singleline);
        cleaned = Regex.Replace(cleaned, @"<div[^>]*class=""(?:osmium|clyde)-code-head""[^>]*>.*?</div>", "", RegexOptions.IgnoreCase | RegexOptions.Singleline);
        cleaned = Regex.Replace(cleaned, @"<div[^>]*class=""(?:osmium|clyde)-code-wrap""[^>]*>(.*?)</div>", "$1", RegexOptions.IgnoreCase | RegexOptions.Singleline);
        var matches = Regex.Matches(cleaned, @"<(h1|h2|h3|p|ul|ol|blockquote|pre|table|div|details|hr)[^>]*>(?:(.*?)</\1>)?", RegexOptions.IgnoreCase | RegexOptions.Singleline);
        if (matches.Count == 0)
        {
            var txt = StripTags(cleaned);
            if (!string.IsNullOrWhiteSpace(txt)) list.Add(("p", txt));
            return list;
        }
        foreach (Match m in matches)
            list.Add((m.Groups[1].Value.ToLowerInvariant(), m.Groups[2].Value));
        return list;
    }

    private static string BuildRuns(string innerHtml, int fontSizeHalfPt = 22, bool forceBold = false, bool mono = false)
    {
        var sb = new StringBuilder();
        var tokens = Regex.Split(innerHtml ?? "", @"(<[^>]+>)");
        bool b = forceBold, it = false, u = false, st = false, sub = false, sup = false;

        foreach (var tok in tokens)
        {
            if (string.IsNullOrEmpty(tok)) continue;
            if (tok.StartsWith("<"))
            {
                var low = tok.ToLowerInvariant();
                if (low.StartsWith("<strong") || low.StartsWith("<b")) b = true;
                else if (low.StartsWith("</strong") || low.StartsWith("</b")) b = forceBold;
                else if (low.StartsWith("<em") || low.StartsWith("<i")) it = true;
                else if (low.StartsWith("</em") || low.StartsWith("</i")) it = false;
                else if (low.StartsWith("<u")) u = true;
                else if (low.StartsWith("</u")) u = false;
                else if (low.StartsWith("<s") && !low.StartsWith("<span") && !low.StartsWith("<sub") && !low.StartsWith("<sup") && !low.StartsWith("<sum")) st = true;
                else if (low.StartsWith("</s") && !low.StartsWith("</span") && !low.StartsWith("</sub") && !low.StartsWith("</sup") && !low.StartsWith("</sum")) st = false;
                else if (low.StartsWith("<sub")) sub = true;
                else if (low.StartsWith("</sub")) sub = false;
                else if (low.StartsWith("<sup")) sup = true;
                else if (low.StartsWith("</sup")) sup = false;
                else if (low.StartsWith("<br")) sb.Append("<w:r><w:br/></w:r>");
                continue;
            }

            var text = WebUtility.HtmlDecode(tok).Replace("\u200B", "");
            if (string.IsNullOrEmpty(text)) continue;
            sb.Append("<w:r><w:rPr>");
            if (mono) sb.Append("<w:rFonts w:ascii=\"Consolas\" w:hAnsi=\"Consolas\"/>");
            if (b) sb.Append("<w:b/>");
            if (it) sb.Append("<w:i/>");
            if (u) sb.Append("<w:u w:val=\"single\"/>");
            if (st) sb.Append("<w:strike/>");
            if (sub) sb.Append("<w:vertAlign w:val=\"subscript\"/>");
            else if (sup) sb.Append("<w:vertAlign w:val=\"superscript\"/>");
            sb.Append($"<w:sz w:val=\"{fontSizeHalfPt}\"/>");
            sb.Append($"</w:rPr><w:t xml:space=\"preserve\">{SecurityElement.Escape(text)}</w:t></w:r>");
        }
        return sb.Length > 0 ? sb.ToString() : "<w:r><w:t/></w:r>";
    }

    private static string BuildWordTable(string tableInner)
    {
        var sb = new StringBuilder("<w:tbl><w:tblPr><w:tblBorders><w:top w:val=\"single\" w:sz=\"4\" w:color=\"CCCCCC\"/><w:left w:val=\"single\" w:sz=\"4\" w:color=\"CCCCCC\"/><w:bottom w:val=\"single\" w:sz=\"4\" w:color=\"CCCCCC\"/><w:right w:val=\"single\" w:sz=\"4\" w:color=\"CCCCCC\"/><w:insideH w:val=\"single\" w:sz=\"4\" w:color=\"CCCCCC\"/><w:insideV w:val=\"single\" w:sz=\"4\" w:color=\"CCCCCC\"/></w:tblBorders></w:tblPr>");
        foreach (Match tr in Regex.Matches(tableInner, @"<tr[^>]*>(.*?)</tr>", RegexOptions.Singleline | RegexOptions.IgnoreCase))
        {
            sb.Append("<w:tr>");
            foreach (Match td in Regex.Matches(tr.Groups[1].Value, @"<(td|th)[^>]*>(.*?)</\1>", RegexOptions.Singleline | RegexOptions.IgnoreCase))
                sb.Append($"<w:tc><w:p>{BuildRuns(td.Groups[2].Value, 22, td.Groups[1].Value.Equals("th", StringComparison.OrdinalIgnoreCase))}</w:p></w:tc>");
            sb.Append("</w:tr>");
        }
        sb.Append("</w:tbl>");
        return sb.ToString();
    }

    private static string StripTags(string html) => WebUtility.HtmlDecode(Regex.Replace(html ?? "", @"<[^>]+>", " "));

    private static void WriteEntry(ZipArchive zip, string path, string content)
    {
        var entry = zip.CreateEntry(path, CompressionLevel.Optimal);
        using var sw = new StreamWriter(entry.Open(), new UTF8Encoding(false));
        sw.Write(content);
    }
}
