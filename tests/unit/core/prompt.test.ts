import { describe, expect, it } from "vitest";
import { buildPrompt, buildRetryPrompt, eventLine } from "@/core/prompt";
import { loadDirectorFixture } from "@fixtures/director";
import { event, makeCtx } from "./helpers";

const all = (p: { system: string; user: string }) => `${p.system}\n${p.user}`;

describe("buildPrompt", () => {
  it("uses the user's name, about line, areas, rules, priorities, and times", () => {
    const ctx = makeCtx({
      user: { name: "Priya", about: "A sophomore in nursing who works weekends." },
    });
    ctx.settings.rules = ["Never schedule anything before 9 on Mondays."];
    ctx.settings.priorities = ["clinicals", "sleep"];
    const p = buildPrompt(ctx);
    expect(p.system).toContain("You are Priya's Director");
    expect(p.system).toContain("About Priya: A sophomore in nursing who works weekends.");
    expect(p.system).toContain(
      "Priya's standing rules:\n- Never schedule anything before 9 on Mondays.",
    );
    expect(p.system).toContain("- Priorities in order: 1) clinicals, 2) sleep.");
    expect(p.system).toContain(
      "- Aim for lights out by 11:00p on weeknights. Never schedule before 7:00a or after 10:00p.",
    );
    expect(p.system).toContain("school (School), work (Work), personal (Personal)");
    expect(p.system).toContain('"area":"school|work|personal|meal|travel|other"');
    expect(p.system).toContain("No em dashes.");
    expect(p.user).toContain("Date: Monday, Oct 5 (2026-10-05). Plan the whole day.");
  });

  it("contains no fixture-specific strings for a generic user", () => {
    const text = all(buildPrompt(makeCtx()));
    for (const s of [
      "Riley",
      "Acme",
      "Robotics",
      "Chess Club",
      "Film Club",
      "Cloud Club",
      "James",
      "volunteering",
      "BIO 210",
      " his ",
      " he ",
    ])
      expect(text).not.toContain(s);
  });

  it("lists events in the user's timezone, tasks, and resume notes", () => {
    const ctx = makeCtx({
      events: [
        { ...event("Calc II", "09:00", "09:50"), location: "Math 110", calendarId: "Classes" },
      ],
      upcoming: [
        event("Calc II", "09:00", "09:50"),
        event("Midterm", "10:00", "11:00", "2026-10-12"),
        {
          id: "fb",
          title: "Fall break",
          start: "2026-10-15T05:00:00.000Z",
          end: "2026-10-17T05:00:00.000Z",
          allDay: true,
        },
      ],
      resumeNotes: [{ area: "school", note: "Essay: intro done." }],
    });
    ctx.tasks[0] = { ...ctx.tasks[0]!, high: true, due: "2026-10-08", note: "Use the outline." };
    const p = buildPrompt(ctx);
    expect(p.user).toContain(
      "Calendar for this day:\nMon 10/5 09:00-09:50 [Classes] Calc II @ Math 110",
    );
    expect(p.user).toContain(
      "Next 14 days (for heads-up and deadline pressure):\nMon 10/12 10:00-11:00 Midterm\nThu 10/15 to Fri 10/16 all day Fall break",
    );
    expect(p.user).toContain(
      "- id=t1 | Essay draft | area School | est 60 min | due 2026-10-08 | HIGH | Use the outline.",
    );
    expect(p.user).toContain("- id=t2 | Laundry | area Personal | est 30 min | due none");
    expect(p.user).toContain(
      "Resume notes (where they left off in each area):\n- School: Essay: intro done.",
    );
    expect(p.user).toContain("History scorecard, last 14 days:\n(no history yet)");
  });

  it("handles fromNow and a what-changed note", () => {
    const p = buildPrompt(makeCtx(), { fromNow: "14:20", note: "Practice got cancelled." });
    expect(p.user).toContain("It is now 14:20. Replan only from now until the end of the day.");
    expect(p.user).toContain("What changed: Practice got cancelled.");
    expect(buildPrompt(makeCtx()).user).not.toContain("What changed");
  });

  it("includes body, alarm, yesterday's experiment and notes, and the shutdown note", () => {
    const ctx = makeCtx({
      history: [{ date: "2026-10-04", experiment: "No phone in bed.", notes: "Tired." }],
      today: {
        body: { sleepMin: 340, charge: 35 },
        alarm: { rang: "07:00", snoozes: 3 },
        bedtimeLastNight: "00:40",
        shutdownNote: "Start with the essay.",
      },
    });
    const u = buildPrompt(ctx).user;
    expect(u).toContain("Bedtime the night before: 00:40.");
    expect(u).toContain("Body today (from their wearable): slept 5.7h, BioCharge 35.");
    expect(u).toContain("Alarm this morning: alarm rang 7:00a, 3 snoozes.");
    expect(u).toContain("Experiment Jordan is trying today: No phone in bed.");
    expect(u).toContain("Their notes from the day before: Tired.");
    expect(u).toContain("Jordan's note for this day: Start with the essay.");
    expect(u).toContain("What actually happened the last 3 days:\n2026-10-04: notes: Tired.");
  });

  it("handles each reading setting", () => {
    const ctx = makeCtx();
    expect(buildPrompt(ctx).system).toContain('Daily reading is off: set "reading" to null.');
    ctx.settings.reading = { kind: "bible", book: "Proverbs" };
    let p = buildPrompt(ctx);
    expect(p.system).toContain("Daily reading: Jordan is reading through Proverbs.");
    expect(p.system).toContain("World English Bible");
    expect(p.user).toContain("Daily reading: Start at the beginning of Proverbs.");
    ctx.settings.reading = { kind: "bible", book: "Proverbs", lastRef: "Proverbs 1:1-7" };
    p = buildPrompt(ctx);
    expect(p.user).toContain(
      "The last passage was Proverbs 1:1-7; give the next passage in order.",
    );
    ctx.settings.reading = { kind: "quote" };
    expect(buildPrompt(ctx).system).toContain("public-domain quote");
  });

  it("ports Riley's v4 rules from the fixture, not from app code", () => {
    const p = buildPrompt(loadDirectorFixture("student-weekday"));
    expect(p.system).toContain("You are Riley's Director");
    expect(p.system).toContain("About Riley: A college junior");
    expect(p.system).toContain("Sunday: volunteering 10:00-11:10.");
    expect(p.system).toContain("Riley is reading through James.");
    expect(p.user).toContain("The last passage was James 1:1-4");
    expect(p.user).toContain("Date: Tuesday, Oct 6 (2026-10-06).");
    expect(p.user).toContain("Tue 10/6 09:30-10:45 [Classes] BIO 210 @ Science Hall 153");
    expect(p.user).toContain('Repeatedly skipped: "Internship applications (two)" x2.');
  });
});

describe("buildRetryPrompt", () => {
  it("appends the error list to the user prompt", () => {
    const p = buildRetryPrompt({ system: "S", user: "U" }, ["a is wrong", "b is missing"]);
    expect(p.system).toBe("S");
    expect(p.user).toBe(
      "U\n\nYour previous plan was rejected for these reasons:\n- a is wrong\n- b is missing\nFix every one of them and respond again with the full plan.",
    );
  });
});

describe("eventLine", () => {
  it("shows single all-day events without a range", () => {
    expect(
      eventLine(
        {
          id: "x",
          title: "Spirit Day",
          start: "2026-10-05T05:00:00.000Z",
          end: "2026-10-06T05:00:00.000Z",
          allDay: true,
        },
        "America/Chicago",
      ),
    ).toBe("Mon 10/5 all day Spirit Day");
  });
});
