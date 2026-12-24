# UX Research Brief

Research done on Oct 14, 2026 for the UI cleanup. It covers what other daily planners do, what an iPhone Home Screen web app can and cannot do in 2026, accessibility rules, and what the research says about sticking with a planner. Competitor details come from store listings, screenshot libraries, and reviews; items that could not be checked are under Gaps.

## What Other Planners Do

- **Structured:** one vertical timeline of tasks, events, and routines, with block height equal to duration and gaps visible [1]. Week strip on top, an add button, and bottom tabs (Timeline, Inbox, AI). About 14 onboarding sections, including a paywall [2].
- **Tiimo:** icon timeline, timers per step, a focus screen with a progress ring, and "what's next" widgets [3]. Date strip, collapsible Morning, Afternoon, and Evening groups, a pinned focus card, and an end-of-day review that moves leftovers to tomorrow. About 14 onboarding steps with an early paywall [4].
- **Sunsama:** a morning ritual of 5 to 10 minutes (review yesterday, estimate, workload warning, set a shutdown time). Shutdown takes about 2 minutes and notifies at the chosen time [5]. Reviewers say the full rituals only work well on a computer [6].
- **Motion:** places tasks in gaps automatically and reshuffles when meetings move. Needs a duration and priority on every task. The phone app is described as less polished [7].
- **Amie:** an hourly day timeline with a current-time line and a bottom inbox sheet. Onboarding has a paywall, then asks for notifications [8].
- **Akiflow:** the phone is for capture: bottom tabs (inbox, today, search, create), Siri, a widget, and long-press capture. "Time blocking your whole day? That's desktop work." [9]
- **Llama Life:** Now and Not Now lists, a countdown per task, a finish-time estimate, and confetti on check-off [10]. A chime when time is up, then extend or done; ideas can be added mid-task [11].
- **Things 3:** Today shows calendar events above to-dos, plus a separate This Evening list [12].

### Worth Copying

1. One merged timeline with gaps visible [1].
2. A pinned Now card with a countdown and what is next [4][11].
3. Capture without leaving the current task [11][9].
4. Inbox or Not Now parking lists [10][8].
5. A workload warning before the day starts [5].
6. Short rituals, with shutdown nudged at a chosen time [5].
7. One-tap carry-forward of leftovers [4].
8. Explain notifications before the system prompt [4][13].

### Worth Avoiding

1. A paywall before any value [2][4][8].
2. Long onboarding that cannot be skipped [4][9].
3. Silent reshuffling plus required fields on every task [7].

**Sticking with it:** reviewers say people who quit stop doing the morning ritual, not the tool [6]; one credits the 2-minute shutdown (a single reviewer) [5].

## iPhone Home Screen App Facts (2026)

- **Web Push:** iOS 16.4 and later, Home Screen apps only, manifest `display` of `standalone` or `fullscreen`. Permission must come from a tap. The badge works through `setAppBadge` once allowed [14].
- **Declarative Web Push:** iOS 18.4 and later for Home Screen apps [15]. No service worker needed; the payload has `"web_push": 8030` plus `notification` with `title` and `navigate`, and optional `app_badge`. It always shows [16].
- **Reliability (developer reports):** subscriptions can vanish after 1 to 2 weeks; every push must show a notification; delete a subscription only on a 404 or 410 [17].
- **Install:** there is no install prompt; people add the app by hand [18]. iOS 26 opens Home Screen sites as web apps by default [19]. Detect with `matchMedia('(display-mode: standalone)')` [20] or `navigator.standalone` [21].
- **Safe areas:** `viewport-fit=cover` draws edge to edge and needs `env(safe-area-inset-*)` padding, especially for a bottom tab bar over the home indicator [22].
- **Status bar:** `default`, `black`, or `black-translucent`, standalone only. `black-translucent` always uses white status bar text [18][21].
- **Viewport and zoom:** `100vh` overshoots with toolbars; `svh`, `lvh`, and `dvh` need Safari 15.4 or later [23]. Inputs under 16px zoom the page on focus; `maximum-scale` hurts accessibility [24].
- **Overscroll:** a standalone page can rubber-band even with `overflow: hidden` [25]; `overscroll-behavior: contain` stops scroll chaining but the bounce may stay [26].
- **Storage:** Home Screen apps get browser-app quotas, but eviction is best effort [27].

**Gaps:** native pull-to-refresh in standalone mode, Background Sync on iOS (assume none), check-off gestures in Things 3 and Motion, tab names for Sunsama, Amie, and Motion, and any trial of time-blocking adherence.

## Accessibility

- **Targets:** Apple's default is 44 by 44 points, minimum 28 by 28, with about 12 points around controls [28]. WCAG 2.5.8 AA needs 24 by 24 CSS pixels or spacing [29].
- **Contrast:** 4.5:1 for text up to 17 points, 3:1 at 18 points or bold. Check dark mode. Never use color alone [28].
- **Type and motion:** iOS default text is 17 points, minimum 11, and text should survive 200% enlargement. Under Reduce Motion, swap slides and zooms for fades [28]. The web can follow Dynamic Type with `font: -apple-system-body` [30].
- **Tab bar:** for navigation, not actions. Keep it visible, use fewer tabs, avoid a More tab, never hide or disable a tab, and use one-word labels with icons. No fixed maximum is stated [31].
- **Sheets:** medium and large sizes, a grabber, swipe to dismiss, one at a time, full screen for multistep tasks [32]. Every swipe needs a button too [28].

## Behavior And Sticking With It

- **If-then plans:** across 94 studies, implementation intentions had a medium-to-large effect on reaching goals (d = 0.65) [33].
- **Planning fallacy:** people underestimate how long things take even after overruns. Smaller steps and comparing with similar past tasks help [34].
- **Shutdown:** in a study of 57 students, writing a to-do list before bed may help people fall asleep faster (small sample) [35].
- **Dropping off:** iPhone apps keep 2.7% (Education) to 3.9% (Health and Fitness) of users at day 30, with the steepest drop in the first 72 hours (vendor source) [13].
- **Notifications:** in 1,255 users over 89 days, a push raised 24-hour engagement by 3.9%, peaking near 12:30 p.m. (exploratory; authors tied to a vendor) [36].
- **Streaks:** a draft randomized trial with about 60,000 students in Peru found streak highlights raised weekly use among people who had started; reminders did better for first use [37]. Broken streaks raise the chance of quitting [38].

## Recommendations For Switchboard

Ranked by impact. The status after the Oct 14 cleanup is in brackets.

1. **Three tabs, not six: Today, Tasks, Log.** Settings becomes a header gear, Resume Notes sits under Tasks and shows on the Now card, and Shutdown is a flow [31]. [Done.]
2. **A Now card on top of Today:** minutes left, what is next, a big Done button; Partly, Skipped, and Didn't Work open a sheet [4][11][32][28]. [Done, with a progress bar instead of a ring.]
3. **Onboarding of four steps or fewer:** calendar, wake and shutdown times, the first plan in session one, then notifications. No paywall [2][4][13]. [Partly: still five steps, all skippable, with a progress bar and Finish With Defaults always visible.]
4. **Capture without leaving the block:** a + button opens a sheet with a focused field of 16px or larger [11][24][32]. [Done: Brain Dump button on Today, + on Tasks.]
5. **The morning ritual is a short review:** the plan, an over-capacity warning with one-tap defer, then Accept. No drag and drop on the phone [5][9]. [Not yet.]
6. **Shutdown is a two-minute flow** fired by a push at a chosen time: outcomes, carry-forward, a one-line reflection, and a preview of tomorrow [5][35][32]. [Partly: numbered steps, and leftover blocks are logged in place with one tap each; the push already fires an hour before bedtime.]
7. **Ask for push only in the installed app:** detect standalone mode, show Add to Home Screen steps in Safari, then an Enable button [14][20][19]. [Done: Settings, plus a card on Today that explains reminders, then asks from a tap, or shows the install steps in iPhone Safari.]
8. **Cap notifications,** explain why before the system prompt, and send Declarative Web Push payloads with `app_badge` [13][16][36]. [Done: pushes use the declarative format; the app sets the Home Screen badge to the number of finished blocks not logged yet. Pushes are already limited to wake, shutdown, and opt-in block nudges.]
9. **App shell:** `viewport-fit=cover`, safe-area padding top and bottom, `min-height: 100dvh` with a `100vh` fallback, and a solid background color [22][18][23]. [Done, except `black-translucent`; see DECISIONS.md.]
10. **Touch targets of 44px or more with room between them;** every swipe also gets a visible button [28][29]. [Done for buttons, fields, chips, and check circles.]
11. **Contrast and type:** 4.5:1 text, status as icon plus label, fades under Reduce Motion [28][30]. [Done for contrast and motion; Dynamic Type not yet.]
12. **The server is the source of truth:** treat local data as disposable, re-check the push subscription on each launch, add a refresh control [27][17][25]. [Done differently: the installed app reloads its data when it returns after 5 minutes or on a new day, and re-sends the push subscription once a day, renewing it if Safari dropped it.]
13. **Write blocks as if-then plans** ("At 2:00 in the library, start problem set 3; if it is closed, do X") [33]. [Not yet; a Director prompt change.]
14. **Calibrate durations from the Log:** planned versus actual, padding task types that run long [34]. [Not yet.]
15. **Show a soft count** ("planned 9 of the last 14 days"), not a fragile streak, and no guilt copy [37][38]. [Done on Log: "N of the last 14 days have something logged."]

## Sources

1. Structured review, Saner.AI, https://blog.saner.ai/structured-review/
2. Structured screens, ScreensDesign, https://screensdesign.com/apps/structured-daily-planner/
3. Tiimo visual planning, https://tiimoapp.com/product/visual-planning
4. Tiimo screens, ScreensDesign, https://screensdesign.com/apps/tiimo-ai-plan-focus-to-do/?vs=289468
5. Sunsama review, Zala, https://dhruvirzala.com/sunsama-review/
6. Sunsama review, Dupple, https://dupple.com/reviews/sunsama
7. Motion review, Dupple, https://dupple.com/reviews/motion
8. Amie screens, ScreensDesign, https://screensdesign.com/apps/amie-todos-calendar/
9. Akiflow review, Zala, https://dhruvirzala.com/?p=8376
10. Llama Life, App Store, https://apps.apple.com/pl/app/llama-life-adhd-routine-task/id6454469750
11. Llama Life review, Focus Bear, https://www.focusbear.io/blog-post/review-of-llama-life-by-an-audhder
12. Things features, https://culturedcode.com/things/features/
13. App retention, Braze (vendor), https://www.braze.com/resources/articles/mobile-app-retention
14. Web Push for iOS web apps, WebKit, https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/
15. Safari 18.4 features, WebKit, https://webkit.org/blog/16574/webkit-features-in-safari-18-4/
16. Declarative Web Push, WebKit, https://webkit.org/blog/16535/meet-declarative-web-push/
17. iOS PWA push in 2026, Webscraft (developer blog), https://webscraft.org/blog/pwa-pushspovischennya-na-ios-u-2026-scho-realno-pratsyuye?lang=en
18. Native-like PWAs, Spicefactory, https://spicefactory.co/blog/native-like-pwas.md
19. Safari 26.0 features, WebKit, https://webkit.org/blog/17333/webkit-features-for-safari-26-0/
20. display-mode, MDN, https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/display-mode
21. Configuring web apps, Apple, https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/SafariWebContent/ConfiguringWebApplications/ConfiguringWebApplications.html
22. Designing for iPhone X, WebKit, https://webkit.org/blog/7929/designing-websites-for-iphone-x/
23. Viewport units, web.dev, https://web.dev/blog/viewport-units
24. iOS input zoom, CSS-Tricks, https://css-tricks.com/?p=339455
25. WebKit bug 214781, https://bugs.webkit.org/show_bug.cgi?id=214781
26. overscroll-behavior, MDN, https://developer.mozilla.org/en-US/docs/Web/CSS/overscroll-behavior
27. Storage policy, WebKit, https://webkit.org/blog/14403/updates-to-storage-policy/
28. Accessibility, Apple Human Interface Guidelines, https://developer.apple.com/design/human-interface-guidelines/accessibility
29. Target size, WCAG 2.2, https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html
30. System font, WebKit, https://webkit.org/blog/3709/using-the-system-font-in-web-content/
31. Tab bars, Apple Human Interface Guidelines, https://developer.apple.com/design/human-interface-guidelines/tab-bars
32. Sheets, Apple Human Interface Guidelines, https://developer.apple.com/design/human-interface-guidelines/sheets
33. Implementation intentions, National Cancer Institute, https://cancercontrol.cancer.gov/brp/research/constructs/implementation-intentions
34. Planning fallacy, SPSP, https://spsp.org/news-center/blog/buehler-planning-fallacy
35. To-do writing and sleep, Baylor, https://news.web.baylor.edu/news/story/2018/can-writing-your-dos-help-you-doze-baylor-study-suggests-jotting-down-tasks-can
36. Push timing trial, JMIR 2018, https://mhealth.jmir.org/2018/11/e10123/
37. Streaks to Success, Northwestern IPR, https://www.ipr.northwestern.edu/documents/working-papers/2026/wp-26-05.pdf
38. Streak creep, The Decision Lab, https://thedecisionlab.com/fr-CA/insights/consumer-insights/streak-creep-the-perils-of-too-much-gamification
