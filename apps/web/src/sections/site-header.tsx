export function SiteHeader({ onNearApp }: { readonly onNearApp: () => void }) {
  return (
    <header className="flex items-center justify-between px-gutter">
      <a href="#top" className="py-2 text-[1.3125rem] font-extrabold tracking-[-0.035em] sm:text-2xl">
        Redline
      </a>
      <nav className="flex gap-4.5 text-sm font-[550] sm:gap-7 sm:text-[0.9375rem]">
        <a href="#proof" className="py-3 underline-offset-4 hover:underline">
          Testnet proof
        </a>
        <a
          href="#home"
          className="link py-3"
          onPointerEnter={onNearApp}
          onFocus={onNearApp}
          onTouchStart={onNearApp}
        >
          Your agent
        </a>
      </nav>
    </header>
  );
}
