import { useEffect } from "react";
import { useLocation, useParams } from "react-router-dom";
import { TurnStory } from "@/components/TurnStory";
import { useWide } from "@/lib/wide";

/** The Turns page: what the agent needs from you, what it did, and what changed and why. */
export function TurnPage() {
  const { session = "" } = useParams();
  const wide = useWide(1000);
  const { hash, key } = useLocation();
  // #files (Alt T F): to the third question once it is drawn, with the focus on its first link.
  useEffect(() => {
    if (hash !== "#files") return;
    const end = Date.now() + 3000;
    const t = setInterval(() => {
      const el = document.querySelector<HTMLElement>("[data-turn-changed] a");
      if (el) { el.closest("section")?.scrollIntoView?.({ block: "start" }); el.focus({ preventScroll: true }); }
      if (el || Date.now() > end) clearInterval(t);
    }, 60);
    return () => clearInterval(t);
  }, [hash, key]);
  return (
    <div className="page !max-w-[76rem]">
      <h1 className="sr-only">Turns</h1>
      <TurnStory key={session} session={session} wide={wide} />
    </div>
  );
}
