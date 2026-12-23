/** The words beside the form. On a phone the form comes first, so they stay on larger screens only. */
export function SceneLine({ title, body, children }: { title: string; body?: string; children?: React.ReactNode }) {
  return (
    <div className="hidden lg:block">
      <p className="max-w-[14ch] text-balance text-5xl font-semibold leading-[1.1] tracking-tight xl:text-6xl [&:lang(km)]:max-w-none [&:lang(km)]:text-4xl [&:lang(km)]:leading-[1.5]">{title}</p>
      {body && <p className="mt-5 max-w-[50ch] text-lg text-white/85">{body}</p>}
      {children}
    </div>
  );
}
