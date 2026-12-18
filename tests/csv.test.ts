import { describe, expect, it } from "vitest";
import { extractRef, mapInstagramRow, mapPersonRow, mapYoutubeRow, parseCsv, parseCsvObjects } from "../src/lib/csv.ts";
import { categoryToLane, classifyLane, normalizeLane } from "../src/lib/lanes.ts";

describe("csv", () => {
  it("handles quotes, commas, CRLF and BOM", () => {
    expect(parseCsv('\uFEFFname,note\r\n"Smith, J","say ""hi"""\r\n')).toEqual([["name", "note"], ["Smith, J", 'say "hi"']]);
  });
  it("extracts refs and treats placeholders as no handle", () => {
    expect(extractRef("@Foo.Bar")).toEqual({ handle: "@foo.bar", ytId: null });
    expect(extractRef("https://www.youtube.com/@SomeOne/videos").handle).toBe("@someone");
    expect(extractRef("https://youtube.com/channel/UCabcdefghijklmnopqrstuv").ytId).toBe("UCabcdefghijklmnopqrstuv");
    expect(extractRef("https://www.youtube.com/c/BlackySpeakz").handle).toBe("@blackyspeakz");
    expect(extractRef("https://www.youtube.com/vedantrusty").handle).toBe("@vedantrusty");
    for (const p of ["", "n/a", "-", "none", "tbd", "Not found"]) expect(extractRef(p)).toEqual({ handle: null, ytId: null });
  });
  it("maps the three real header sets", () => {
    const yt = mapYoutubeRow(parseCsvObjects("set,category,name_as_written,channel,handle,url,what_it_covers,confidence,note\nA,Fitness,Raw Name,Real Name,@Handle,,workouts,high,")[0]);
    expect(yt).toMatchObject({ name: "Real Name", handle: "@handle", category: "Fitness", notFound: false });
    expect(mapYoutubeRow(parseCsvObjects("set,category,name_as_written,channel,handle,url,what_it_covers,confidence,note\n1,X,Written,Not found,,,x,Check with Arpan,")[0])).toMatchObject({ name: "Written", notFound: true });
    expect(mapPersonRow(parseCsvObjects("category,name,lane,notes\nSports,MS Dhoni,Discipline,cricket")[0])).toMatchObject({ handle: null });
    expect(mapPersonRow(parseCsvObjects("category,name,lane,handle\nSports,A B,Bars,@abc")[0])).toMatchObject({ handle: "@abc" });
    expect(mapInstagramRow(parseCsvObjects("set,name_as_written,display_name,handle,url,what_they_post,lane,confidence,note\nA,Raw,Shown,@Insta,,memes,Laughs,high,")[0])).toMatchObject({ name: "Shown", handle: "@insta" });
  });
});

describe("lanes", () => {
  it("maps the agreed YouTube categories", () => {
    const cases: [string, string][] = [["Rap/Music", "bars"], ["Comedy", "laughs"], ["Tech", "build"], ["Podcast", "mindset"], ["Psychology/Spirit", "mindset"], ["Spirituality/Psychology", "mindset"], ["Fitness", "discipline"], ["Sports", "gameday"], ["Actors/Movies", "screen"]];
    for (const [cat, lane] of cases) expect(categoryToLane(cat)).toBe(lane);
    expect(categoryToLane("General")).toBeNull();
  });
  it("normalizes lane names from the personalities file", () => {
    expect(normalizeLane("Game day")).toBe("gameday");
    expect(normalizeLane("Bars")).toBe("bars");
    expect(normalizeLane("Screen")).toBe("screen");
    expect(normalizeLane("nonsense")).toBeNull();
  });
  it("falls back to keywords", () => {
    expect(classifyLane("Streamer; football, world tours")).toBe("gameday");
    expect(classifyLane("said hi")).toBeNull();
  });
});
