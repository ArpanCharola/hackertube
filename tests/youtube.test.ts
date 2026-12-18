import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { formatFor, parseAtom, parseDuration } from "../src/lib/youtube.ts";
import { verifySignature, ytIdFromTopic } from "../src/lib/websub.ts";

const ATOM = `<?xml version='1.0' encoding='UTF-8'?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom">
 <entry>
  <id>yt:video:dQw4w9WgXcQ</id>
  <yt:videoId>dQw4w9WgXcQ</yt:videoId>
  <yt:channelId>UCabcdefghijklmnopqrstuv</yt:channelId>
  <title>Tom &amp; Jerry &quot;live&quot;</title>
  <published>2026-12-17T10:00:00+00:00</published>
  <updated>2026-12-17T10:05:00+00:00</updated>
 </entry>
</feed>`;

describe("youtube helpers", () => {
  it("parses ISO durations", () => {
    expect(parseDuration("PT1H2M3S")).toBe(3723);
    expect(parseDuration("PT45S")).toBe(45);
    expect(parseDuration("P1DT1M")).toBe(86460);
    expect(parseDuration(undefined)).toBeNull();
  });
  it("decides short vs long", () => {
    expect(formatFor(59)).toBe("short");
    expect(formatFor(181)).toBe("long");
    expect(formatFor(null, "wow #Shorts")).toBe("short");
    expect(formatFor(null, "wow")).toBe("long");
  });
  it("parses a WebSub Atom push", () => {
    const [e] = parseAtom(ATOM);
    expect(e.ytId).toBe("dQw4w9WgXcQ");
    expect(e.channelYtId).toBe("UCabcdefghijklmnopqrstuv");
    expect(e.title).toBe('Tom & Jerry "live"');
    expect(e.publishedAt).toBe(Date.UTC(2026, 11, 17, 10));
  });
});

describe("websub", () => {
  it("verifies signatures in constant time", () => {
    const sig = "sha1=" + createHmac("sha1", "s3cret").update(ATOM).digest("hex");
    expect(verifySignature("s3cret", ATOM, sig)).toBe(true);
    expect(verifySignature("wrong", ATOM, sig)).toBe(false);
    expect(verifySignature("s3cret", ATOM + "x", sig)).toBe(false);
    expect(verifySignature("s3cret", ATOM, null)).toBe(false);
    expect(verifySignature("s3cret", ATOM, "md5=abc")).toBe(false);
  });
  it("reads channel id from topic", () => {
    expect(ytIdFromTopic("https://www.youtube.com/xml/feeds/videos.xml?channel_id=UCx")).toBe("UCx");
    expect(ytIdFromTopic("nonsense")).toBeNull();
  });
});
