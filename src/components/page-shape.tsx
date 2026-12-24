"use client";
// The grey shapes of a page that is on its way. They have the layout of that page, so little moves when
// it arrives. One file for the whole workspace: every loading.tsx shows this one.
import { usePathname } from "next/navigation";
import { useT } from "./i18n";
import { cx } from "./ui";

const B = ({ c }: { c: string }) => <div className={cx("skeleton", c)} />;
const times = (n: number) => Array.from({ length: n }, (_, i) => i);

const Head = ({ button, back }: { button?: boolean; back?: boolean }) => (
  <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
    <div>
      {back && <B c="mb-4 h-4 w-28 rounded" />}
      <B c="h-8 w-52 rounded-lg" />
      <B c="mt-2.5 h-4 w-72 max-w-[70vw] rounded" />
    </div>
    {button && <B c="h-11 w-36 rounded-xl" />}
  </div>
);
const Frame = ({ children, c }: { children: React.ReactNode; c?: string }) => <div className={cx("rounded-2xl border border-line bg-card card-shadow", c)}>{children}</div>;
const Rows = ({ n, round }: { n: number; round?: boolean }) => (
  <Frame c="divide-y divide-line">
    {times(n).map((i) => (
      <div key={i} className="flex items-center gap-3 px-4 py-3">
        <B c={cx("h-10 w-10 shrink-0", round ? "rounded-full" : "rounded-xl")} />
        <div className="flex-1">
          <B c={cx("h-4 rounded", ["w-40", "w-32", "w-48", "w-36"][i % 4]!)} />
          <B c="mt-2 h-3 w-24 rounded" />
        </div>
        <B c="hidden h-4 w-24 rounded sm:block" />
      </div>
    ))}
  </Frame>
);

const SHAPES = {
  home: () => (
    <>
      <div className="mb-5">
        <B c="h-4 w-40 rounded" />
        <B c="mt-2.5 h-9 w-64 rounded-lg" />
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.500fr)_minmax(0,1fr)]">
        <div className="space-y-5">
          <B c="h-48 rounded-2xl" />
          <Post />
        </div>
        <B c="h-72 rounded-2xl" />
      </div>
    </>
  ),
  feed: () => (
    <div className="mx-auto max-w-2xl space-y-5">
      <Post />
      <Post />
    </div>
  ),
  people: () => (
    <>
      <Head button />
      <B c="mb-4 h-11 rounded-xl" />
      <Rows n={8} round />
    </>
  ),
  list: () => (
    <>
      <Head button />
      <Rows n={7} />
    </>
  ),
  detail: () => (
    <>
      <Head back />
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <B c="h-56 rounded-2xl" />
          <B c="h-40 rounded-2xl" />
        </div>
        <B c="h-64 rounded-2xl" />
      </div>
    </>
  ),
  form: () => (
    <div className="max-w-3xl">
      <Head back />
      <Frame c="space-y-5 p-5 sm:p-6">
        {times(5).map((i) => (
          <div key={i}>
            <B c="h-4 w-32 rounded" />
            <B c="mt-2 h-11 rounded-xl" />
          </div>
        ))}
        <B c="h-11 w-36 rounded-xl" />
      </Frame>
    </div>
  ),
  week: () => (
    <>
      <Head />
      <div className="mb-4 grid grid-cols-7 gap-1.5">
        {times(7).map((i) => (
          <B key={i} c="h-16 rounded-xl" />
        ))}
      </div>
      <div className="grid gap-3 lg:grid-cols-5">
        {times(5).map((i) => (
          <div key={i} className={cx("space-y-3", i > 0 && "max-lg:hidden")}>
            <B c="h-20 rounded-xl" />
            <B c={cx("h-28 rounded-xl", i % 2 === 1 && "lg:mt-10")} />
            <B c="h-20 rounded-xl" />
          </div>
        ))}
      </div>
    </>
  ),
  register: () => (
    <>
      <Head back />
      <div className="grid gap-3 sm:grid-cols-2">
        {times(8).map((i) => (
          <Frame key={i} c="p-3">
            <div className="flex items-center gap-3">
              <B c="h-10 w-10 shrink-0 rounded-full" />
              <B c="h-4 w-36 rounded" />
            </div>
            <B c="mt-3 h-11 rounded-xl" />
          </Frame>
        ))}
      </div>
    </>
  ),
  figures: () => (
    <>
      <Head />
      <Frame c="mb-5 flex flex-wrap items-center gap-6 p-5 sm:p-6">
        <div className="skeleton h-28 w-28 shrink-0 rounded-full p-3">
          <div className="h-full w-full rounded-full bg-card" />
        </div>
        <B c="h-36 min-w-52 flex-1 rounded-xl" />
      </Frame>
      <Rows n={5} />
    </>
  ),
  money: () => (
    <>
      <B c="mb-5 h-9 w-32 rounded-lg" />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,25rem)_minmax(0,1fr)]">
        <B c="h-80 rounded-3xl" />
        <Rows n={5} round />
      </div>
    </>
  ),
};

function Post() {
  return (
    <Frame c="p-4 sm:p-5">
      <div className="flex items-center gap-3">
        <B c="h-10 w-10 rounded-full" />
        <div>
          <B c="h-4 w-32 rounded" />
          <B c="mt-2 h-3 w-20 rounded" />
        </div>
      </div>
      <B c="mt-4 h-5 w-3/5 rounded" />
      <B c="mt-3 h-52 rounded-xl" />
    </Frame>
  );
}

export function shapeOf(path: string): keyof typeof SHAPES {
  const p = path.replace(/^\/w\/[^/]+/, "") || "/";
  const id = /\/[0-9a-f]{8}-[0-9a-f-]{27}$/;
  if (p === "/") return "home";
  if (p === "/feed") return "feed";
  if (/\/(new|edit|import|settings|offboard|preferences)$|^\/(setup|settings$)/.test(p)) return "form";
  if (p === "/timetable") return "week";
  if (/^\/attendance\//.test(p)) return "register";
  if (/^\/(my-results|dashboard|my-attendance|finance)$|\/results$/.test(p)) return "figures";
  if (p === "/fees") return "money";
  if (/^\/(students|employees|learners|settings\/members)$/.test(p)) return "people";
  return id.test(p) ? "detail" : "list";
}

export function PageShape() {
  const t = useT();
  const Shape = SHAPES[shapeOf(usePathname())];
  return (
    <div role="status" aria-live="polite">
      <div aria-hidden>
        <Shape />
      </div>
      <span className="sr-only">{t("common.loading")}</span>
    </div>
  );
}
