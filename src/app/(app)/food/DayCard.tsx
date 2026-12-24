"use client";

import Link from "next/link";
import { useTransition } from "react";
import { progress } from "@/core/nutrition";
import { addDaysYmd, shortDay } from "@/core/time";
import type { FoodPageData } from "@/server/food";
import { BackIcon, ChevronIcon } from "@/ui/icons";
import { setTrainingAction } from "./actions";
import type { Toast } from "./FoodView";

const PAST_DAYS = 60;
const href = (date: string, today: string) => (date === today ? "/food" : `/food?date=${date}`);
const n = (v: number) => Math.round(v).toLocaleString();

/** Previous and next day around the date label; no going past today or 60 days back. */
export function DayNav({ data }: { data: FoodPageData }) {
  const prev = addDaysYmd(data.date, -1);
  const next = addDaysYmd(data.date, 1);
  const isToday = data.date === data.today;
  const oldest = addDaysYmd(data.today, -PAST_DAYS);
  return (
    <nav className="daynav" aria-label="Day">
      {prev >= oldest ? (
        <Link className="icon-btn" href={href(prev, data.today)} aria-label="Previous day">
          <BackIcon />
        </Link>
      ) : (
        <span className="icon-btn" aria-hidden="true" />
      )}
      <span className="dn-label">
        {data.label}
        {isToday ? null : (
          <Link className="today-link" href="/food">
            Today
          </Link>
        )}
      </span>
      {isToday ? (
        <span className="icon-btn" aria-hidden="true" />
      ) : (
        <Link className="icon-btn" href={href(next, data.today)} aria-label="Next day">
          <ChevronIcon />
        </Link>
      )}
    </nav>
  );
}

function Bar({ share, label }: { share: number; label: string }) {
  const pct = Math.min(100, Math.round(share * 100));
  return (
    <span
      className={share > 1.05 ? "bar over" : "bar"}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
    >
      <span style={{ width: `${pct}%` }} />
    </span>
  );
}

/** The day's totals: what is left against targets, or plain totals before goals are set. */
export function DayCard({ data, toast }: { data: FoodPageData; toast: Toast }) {
  const [pending, start] = useTransition();
  const t = data.totals;
  const g = data.targets;
  const isToday = data.date === data.today;

  if (!g)
    return (
      <section className="card totals" aria-label="Totals">
        <div className="kcal">
          <span className="n">{n(t.kcal)}</span> kcal {isToday ? "today" : ""}
        </div>
        <div className="macro-row">
          <span>
            <b>{n(t.protein)} g</b> protein
          </span>
          <span>
            <b>{n(t.carbs)} g</b> carbs
          </span>
          <span>
            <b>{n(t.fat)} g</b> fat
          </span>
        </div>
        <Link className="goal-cta" href="/settings/food">
          Set food goals to see what is left each day
          <ChevronIcon />
        </Link>
      </section>
    );

  const p = progress(g, t);
  const over = Math.round(t.kcal - g.kcal);
  const flip = () =>
    start(async () => {
      const r = await setTrainingAction({ date: data.date, training: !g.training });
      if (!r.ok) return toast(r.error, { bad: true });
      toast(g.training ? "Marked as a rest day" : "Marked as a training day", { replace: true });
    });

  return (
    <section className="card totals" aria-label="Totals and targets">
      <div className="t-top">
        <div>
          {isToday ? (
            <>
              <div className="kcal">
                <span className={over > 0 ? "n warn" : "n"}>
                  {n(over > 0 ? over : p.left.kcal)}
                </span>
                {over > 0 ? " kcal over" : " kcal left"}
              </div>
              <div className="note t-sub">
                {n(t.kcal)} of {n(g.kcal)} eaten
              </div>
            </>
          ) : (
            <>
              <div className="kcal">
                <span className="n">{n(t.kcal)}</span> kcal eaten
              </div>
              <div className="note t-sub">
                {t.kcal === 0
                  ? `Target ${n(g.kcal)}`
                  : `${n(Math.abs(over))} ${over > 0 ? "over" : "under"} the ${n(g.kcal)} target`}
              </div>
            </>
          )}
        </div>
        <button
          type="button"
          className="daytype"
          aria-pressed={g.training}
          disabled={pending}
          onClick={flip}
          aria-label={`${g.training ? "Training day" : "Rest day"}. Tap to switch.`}
        >
          {g.training ? "Training Day" : "Rest Day"}
        </button>
      </div>
      <Bar share={p.share.kcal} label="Calories eaten of target" />
      <div className="macro-bars">
        {(["protein", "carbs", "fat"] as const).map((k) => (
          <div key={k}>
            <div className="mb-top">
              <span>{k === "protein" ? "Protein" : k === "carbs" ? "Carbs" : "Fat"}</span>
              <span>
                <b>{n(t[k])}</b> / {g[k]} g
              </span>
            </div>
            <Bar share={p.share[k]} label={`${k} eaten of target`} />
          </div>
        ))}
      </div>
    </section>
  );
}

/** The last 7 days as small bars (tap one to open that day), with the average. */
export function WeekCard({ data }: { data: FoodPageData }) {
  const { days, avg, logged } = data.week;
  const goal = data.targets?.kcal ?? 0;
  const top = Math.max(goal * 1.15, ...days.map((d) => d.kcal), 1);
  return (
    <section className="card week" aria-labelledby="week-h">
      <div className="week-head">
        <h2 id="week-h">Last 7 Days</h2>
        <span className="note">
          {avg
            ? `Avg ${n(avg.kcal)} kcal, ${n(avg.protein)} g protein`
            : "Log a full day to see your average"}
        </span>
      </div>
      <div className="wbars">
        {goal ? (
          <span
            className="wgoal"
            style={{ bottom: `calc(20px + ${goal / top} * (100% - 20px))` }}
            aria-hidden="true"
          />
        ) : null}
        {days.map((d) => (
          <Link
            key={d.date}
            href={href(d.date, data.today)}
            className={d.date === data.date ? "wday on" : "wday"}
            aria-label={`${shortDay(d.date)}: ${n(d.kcal)} kcal`}
            aria-current={d.date === data.date ? "date" : undefined}
          >
            <span className="wcol">
              <span style={{ height: `${Math.max(d.kcal ? 4 : 0, (d.kcal / top) * 100)}%` }} />
            </span>
            <span className="wlab">{shortDay(d.date).slice(0, 2)}</span>
          </Link>
        ))}
      </div>
      {logged ? (
        <p className="note">
          {logged} {logged === 1 ? "day" : "days"} logged
          {goal ? ". The line is today's target." : "."}
        </p>
      ) : null}
    </section>
  );
}
