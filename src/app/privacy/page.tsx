import Link from "next/link";
import { getEnv } from "@/server/env";
import { LEGAL_UPDATED } from "@/ui/legal";
import { PageHeader } from "@/ui/PageHeader";

export const metadata = { title: "Privacy | Switchboard" };

/** Reads ADMIN_EMAILS at request time, so it stays out of the static build. */
export const dynamic = "force-dynamic";

/** Plain-language privacy policy. Public: linked from Sign In and the Google consent screen. */
export default function PrivacyPage() {
  const contact = getEnv().ADMIN_EMAILS[0];
  return (
    <main className="wrap legal" style={{ paddingBottom: 48 }}>
      <PageHeader
        title="Privacy"
        settings={false}
        back={{ href: "/signin", label: "Switchboard" }}
      />
      <p className="sub">Last updated {LEGAL_UPDATED}</p>
      <p>
        Switchboard is a small, invite-only planner. It reads your calendar and what you tell it,
        then plans your day. This page says what it keeps, who else sees it, and how to take it all
        back.
      </p>

      <h2>What Switchboard Keeps</h2>
      <ul>
        <li>Your Google name and email, to sign you in.</li>
        <li>
          Read-only access to Google Calendar (an encrypted token) and a copy of events, for the
          days being planned, from the calendars you pick, so plans fit around them. Switchboard
          never changes your calendar.
        </li>
        <li>
          What you enter: tasks, brain dumps, resume notes, places, settings, reflections, and how
          each planned block went.
        </li>
        <li>
          Body data you choose to send, such as sleep, steps, heart rate, and BioCharge, from an
          iPhone Shortcut or by pasting it.
        </li>
        <li>
          Food you log, your saved foods and meals, and any photos you add to a food. A photo you
          snap for an estimate or a nutrition label is used once and not kept.
        </li>
        <li>
          Food goals if you set them: height, weight, birth year, sex if you choose to give it, your
          goal, and your training days. They are used only to work out your targets.
        </li>
        <li>Your daily plans and the history built from them, so plans improve over time.</li>
        <li>For each device where you turn on reminders, a push address to reach it.</li>
        <li>A daily count of AI use, to keep costs capped.</li>
      </ul>

      <h2>Who Else Sees It</h2>
      <ul>
        <li>
          <strong>Anthropic (Claude).</strong> To write a plan or read a brain dump, Switchboard
          sends the relevant events, tasks, notes, history, and body data to Anthropic&apos;s API,
          which sends back the plan. To estimate a meal, it sends the photo or description and your
          saved foods; to read a nutrition label, only the photo. Anthropic handles it under its
          commercial API terms.
        </li>
        <li>
          <strong>Open Food Facts.</strong> When you scan a barcode, Switchboard looks up only the
          barcode number in this free product database and keeps the answer for anyone who scans
          that product. Product photos load from Open Food Facts, which sees your IP address like
          any website.
        </li>
        <li>
          <strong>Hosting.</strong> The app and its database run with cloud providers (by default
          Vercel and Neon). A scheduler pings the app every few minutes and carries no personal
          data. Reminders pass through Apple&apos;s or your browser&apos;s push service with only a
          title and a line of text.
        </li>
        <li>
          <strong>The admin</strong> who runs this copy of Switchboard can reach the database to
          keep it working.
        </li>
      </ul>
      <p>No ads, no selling data, and no analytics trackers.</p>

      <h2>Google User Data</h2>
      <p>
        Switchboard&apos;s use and transfer to any other app of information received from Google
        APIs will adhere to the{" "}
        <a href="https://developers.google.com/terms/api-services-user-data-policy">
          Google API Services User Data Policy
        </a>
        , including the Limited Use requirements. Calendar data is used only to plan your day. It is
        not used for ads, not sold, and not used to train AI models, and it goes to Anthropic only
        as described above, to build your plan.
      </p>

      <h2>Your Controls</h2>
      <ul>
        <li>
          Download everything Switchboard keeps for you in Settings, under Your Data (JSON or CSV).
        </li>
        <li>
          Delete Account in Settings removes all of it and disconnects Google. It cannot be undone.
        </li>
        <li>
          You can also remove Switchboard&apos;s access from your Google Account settings, under
          third-party connections.
        </li>
      </ul>

      <h2>How It Is Protected</h2>
      <p>
        Traffic uses HTTPS. The Google token is encrypted before it is stored, and the Shortcut
        token is stored only as a hash.
      </p>

      <h2>Changes And Questions</h2>
      <p>
        If this page changes, the date at the top changes too.{" "}
        {contact ? (
          <>
            Questions: <a href={`mailto:${contact}`}>{contact}</a>.
          </>
        ) : (
          "Questions go to the person who invited you."
        )}{" "}
        See also the <Link href="/terms">Terms</Link>.
      </p>
    </main>
  );
}
