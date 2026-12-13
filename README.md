# Terrapin

A simple, private daily weight tracker. Your weigh-ins stay on your own phone: no accounts, no server, nothing uploaded.

## Put it online (GitHub Pages)

1. On github.com, create a new **public** repository. Use a lowercase name with no spaces, such as `terrapin`. The name becomes part of the web address, and capitals matter.
2. Click **Add file → Upload files**, drag in all the files from this folder (not the folder itself), and commit.
3. Go to **Settings → Pages**. Set Source to **Deploy from a branch**, branch **main**, folder **/ (root)**, then **Save**.
4. Wait for the green tick under **Actions**, then open `https://<your-username>.github.io/terrapin/`.

## Install it on a phone

- **iPhone:** open the link in **Safari**, tap **Share → Add to Home Screen**, and always open it from the home-screen icon. iOS keeps a home-screen app's data much more reliably than a browser tab.
- **Android:** open the link in Chrome, tap **⋮ → Add to Home screen** (or **Install app**).

Anyone can use the same link. Each person's data stays on their own phone, completely separate.

## Good to know

- **Back up now and then:** Settings → Export backup. Keep the file in iCloud or Google Drive. To move to a new phone, use Import backup.
- **Sharing progress:** Settings → Share my chart as an image opens the phone's share sheet, so you can send it on WhatsApp.
- **Updating the app:** upload the changed files over the old ones. Everyone gets the new version next time they open it with signal.
- **Benchmarks:** Beginner to Elite for squat, bench and deadlift are Terrapin's own coaching benchmarks, as multiples of bodyweight (e1RM ÷ trend weight), rounded from widely quoted rules of thumb. They aren't a ranking against other lifters, and no outside dataset is used. (Earlier versions used Strength Level's tables, which need a paid licence even for small free apps, so they were removed.) Openly licensed data for real percentiles later: FitnessVolt's gym percentiles (CC BY 4.0, credit "Powered by FitnessVolt") and OpenPowerlifting (public domain, competition lifters). Each lift's card on Trophies has a progress bar (best e1RM ÷ today's trend weight, with a tick at each level). Benchmarks always use the men's or women's choice in Settings, which DOTS shares; they can't be switched off. The old Bodyweight lifts steps (½×, ¾×, 1×…) and the Bodyweight multiples card were removed in 2.67.
- **For your size and P4P:** exercise charts have a third chip, For your size: % change since your first session with your weight change taken into account (change × (starting weight ÷ current weight)^0.67, the allometric scaling used in sports science), against plain % (dashed). P4P (pound-for-pound) is e1RM scaled to an average-weight man (85 kg) or woman (72 kg, Health Survey for England 2021), × 10, with no unit, for comparing the same exercise with someone of the same sex. "Is it working?" shows the typical lift over the last 4 weeks, plain and for your size, with a line whose last point is the headline; the Big three card shows the total as a bodyweight multiple.
- **P4P total:** a card on Lifts adds up your best P4P for each chosen exercise (one or more) (your active plan's exercises by default, or your own pick) within a window: Session, Cycle (your last pass through the plan, the default), 4 weeks or All time. Only the best set counts, never volume. Sets over 10 reps count as if you'd stopped at 10. A point appears only when every chosen exercise has a set in the window. The change is shown in points and as a %.
- **DOTS window:** the Big three's estimated DOTS uses the same windows as the P4P total (Session, Cycle, 4 weeks by default, All time), counts sets over 10 reps as 10, and shows its change in points and as a %.
- **One set of numbers (2.68):** the weight page's calorie figures use the same 4-week rate and the same range as "Is it working?" (1 kg of change ≈ 5,000–7,700 kcal, so a range, rounded once). The trend card shows this week's change and the 4-week pace together, and the goal card says whether your pace is in range as well as where you are against your target line.
- **Lift achievements (2.69):** each unlocked one shows First on, Latest on (the most recent exercise to reach it) and Lifts so far, one per line. Exercise names keep proper nouns and abbreviations in sentences (Romanian deadlift, Bulgarian split squat, EZ-bar, RDL).
- **Bodyweight total and DOTS markers (2.70):** the Big three card shows the total's level (the Benchmarks multiples added up: men's 2¼×, 3½×, 4½×, 6×, 7½×) and the kilos to the next. DOTS gets informal markers at 200, 300, 400, 450 and 500 (women's 125, 225, 325, 375, 425), chosen as the values twelve published guides most often agree on; the DOTS page explains how, and that they're informal.
- **One exercise list (2.71):** Lifts has a single "Your exercises" list: best e1RM, Benchmark badge, last session and the 4-week change (latest e1RM against the first in the last 4 weeks) on each row, sorted By session or By change. "Is it working?" keeps its Strength summary and jumps to the list sorted by change.
- **P4P view (2.72):** the exercise chart's third chip is now P4P. It shows your P4P score and your % change since your first session side by side, with P4P on the chart's left axis and % on the right (the same line in two units).
- **Score charts (2.73):** the P4P total and DOTS charts show the score on the left axis and % change since the first point on the right, with the score and % as a pair of large figures. DOTS's Total kg view keeps one axis.
- **Which set, which session (2.74):** exercise charts have two pickers, remembered per exercise: Best set, Set 1, Set 2… or All sets (each set as its own line); and, for exercises in more than one session, All sessions (dots coloured by session) or one session only (the Volume chart follows it).
- **Volume:** Gym → Lifts shows tonnes lifted per cycle (one pass through your plan, A to the last session), week, session or month. Your average is up to 6 earlier finished periods. Bodyweight moves count no weight. Each exercise page shows its kg per session.
- **Dumbbell pairs and achievements:** for a pair, you say what lifts the weight. "Each arm lifts its own" (presses, curls, flys, rows, shrugs) counts one dumbbell towards lift achievements; "Legs or whole body lift both" (lunges, split squats, RDLs, carries) counts both. Volume always counts both. Unanswered pairs count one dumbbell, which never overstates a lift.
- **Estimated DOTS:** Gym → Lifts → Big three scores your squat + bench + deadlift total for your bodyweight (DOTS, the powerlifting formula). It uses your best e1RM per lift over the last 28 days (sets of up to 10 reps where you have them) and your trend weight. It's an estimate: competitions use real one-rep maxes.
- **Pace gauge:** "Is it working?" shows your weight pace on a bar against your range (0.2–0.4% of bodyweight a week when gaining, 0.5–1% when losing), with your aim, a likely range, last week's pace and a rough calorie figure. Switch kg / % beside it; hide the calories from "How is this worked out?".
