import { REPO_URL } from "@/lib/proof";

export function SiteFooter() {
  return (
    <footer className="mx-gutter mt-[clamp(4.5rem,9vw,8rem)] flex justify-between gap-6 border-t pt-5 pb-11 font-semibold">
      <span>Redline</span>
      <a className="link" href={REPO_URL} target="_blank" rel="noopener">
        View source on GitHub
      </a>
    </footer>
  );
}
