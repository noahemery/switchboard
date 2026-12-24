import Link from "next/link";
import { PageHeader } from "@/ui/PageHeader";
import { LEGAL_UPDATED } from "@/ui/legal";

export const metadata = { title: "Terms | Switchboard" };

/** Plain-language terms of use. Public: linked from Sign In and the Google consent screen. */
export default function TermsPage() {
  return (
    <main className="wrap legal" style={{ paddingBottom: 48 }}>
      <PageHeader title="Terms" settings={false} back={{ href: "/signin", label: "Switchboard" }} />
      <p className="sub">Last updated {LEGAL_UPDATED}</p>

      <h2>The Short Version</h2>
      <p>
        Switchboard is a free, invite-only planner run by one person. Use it to plan your days. Do
        not rely on it for anything you cannot afford to miss.
      </p>

      <h2>Plans Are Suggestions</h2>
      <p>
        Plans come from an AI model and can be wrong: a missed event, a bad time estimate, a store
        that is closed. You are responsible for your own schedule. Check your calendar and the
        source for exams, deadlines, travel, and anything about health or safety. Calories and
        macros are estimates too, from photos, descriptions, or a shared product database, and are
        not medical or nutrition advice.
      </p>

      <h2>Your Account</h2>
      <ul>
        <li>Sign in with your own Google account, and keep your invite code to yourself.</li>
        <li>Your data stays yours. You can download it or delete your account in Settings.</li>
        <li>Do not try to break, overload, or get into other people&apos;s data.</li>
      </ul>

      <h2>No Guarantees</h2>
      <p>
        Switchboard is provided as is, with no warranty, and it may go down, change, or stop. The
        admin may remove an account that is misused. Before shutting Switchboard down for good, the
        admin will try to give notice so you can download your data. To the extent the law allows,
        the admin is not liable for anything that comes from using it.
      </p>

      <h2>Changes</h2>
      <p>
        If these terms change, the date at the top changes too. Using Switchboard after that means
        you accept them. See also the <Link href="/privacy">Privacy</Link> page.
      </p>
    </main>
  );
}
