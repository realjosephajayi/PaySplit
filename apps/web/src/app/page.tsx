import { LandingBackdrop, LandingScene } from "@/components/landing";

export default function Home() {
  return (
    <LandingBackdrop>
      <main id="main" className="flex flex-1">
        <LandingScene />
      </main>
    </LandingBackdrop>
  );
}
