"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { ArrowRight, LogoMark } from "@/components/icons";
import { Modal } from "@/components/modal";

const info = {
  "About PaySplit": {
    title: "About PaySplit",
    body: "Decide how much of each salary goes into your wallets and how much to send to people you support. PaySplit applies your rules when a payment is confirmed.",
  },
  Blog: {
    title: "How a salary split works",
    body: "On a ₦600,000 salary, a 10% investment rule sets aside ₦60,000. If you also save ₦200,000 and send ₦150,000 to family, ₦190,000 stays in your salary account. Percentage rules always use the original salary.",
  },
  Contact: {
    title: "Contact PaySplit",
    body: "Report a problem with this demo on GitHub. The project is public, so leave out personal details, payment references and identity documents.",
  },
  mobile: {
    title: "Use PaySplit on the web",
    body: "This demo runs in your browser. Mobile downloads are not available yet.",
  },
};

type Topic = keyof typeof info;
const topics = ["About PaySplit", "Blog", "Contact"] as const;
const focus = "rounded focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white";

export function LandingNav({ onSelect }: { onSelect?: (topic: Topic) => void }) {
  return (
    <header className="ps-nav">
      <Link className={`flex items-center gap-2.5 font-medium ${focus}`} href="/">
        <LogoMark size={26} /> Paysplit
      </Link>
      {onSelect && (
        <nav aria-label="Explore" className="flex items-center justify-center gap-7 lg:gap-10">
          {topics.map((topic) => (
            <button key={topic} className={`cursor-pointer hover:underline ${focus}`} type="button" onClick={() => onSelect(topic)}>
              {topic}
            </button>
          ))}
        </nav>
      )}
      <nav aria-label="Account" className="flex items-center gap-3 text-sm sm:gap-8">
        <Link href="/sign-in" className={`flex items-center gap-2 hover:underline ${focus}`}>
          Login <ArrowRight size={18} className="hidden sm:block" />
        </Link>
        <Link href="/sign-up" className="flex h-11 items-center gap-2 rounded-xl bg-primary-500 px-3 transition hover:bg-primary-600 focus-visible:outline-2 focus-visible:outline-offset-4 sm:h-[60px] sm:px-4">
          Get Started <ArrowRight size={18} className="hidden sm:block" />
        </Link>
      </nav>
    </header>
  );
}

export function LandingBackdrop({ children }: { children: React.ReactNode }) {
  return <div className="ps-backdrop relative flex min-h-dvh flex-1 flex-col overflow-hidden text-white">{children}</div>;
}

export function LandingScene({ background = false }: { background?: boolean }) {
  const [topic, setTopic] = useState<Topic | null>(null);
  const Heading = background ? "div" : "h1";
  return (
    <div className="ps-scene" inert={background} aria-hidden={background || undefined}>
      <LandingNav onSelect={setTopic} />
      <Image className="ps-laptop" src="/landing/laptop.webp" alt="" width={1440} height={665} unoptimized loading="eager" />
      <div className="ps-message">
        <Heading className="ps-headline">
          We automate<br />salary partitions<br />that ignite<br />financial clarity.
        </Heading>
        <div className="mt-7 flex max-w-full gap-2">
          {(["apple", "google"] as const).map((store) => (
            <button key={store} type="button" onClick={() => setTopic("mobile")} className="min-w-0 cursor-pointer rounded-[18px] hover:brightness-125 focus-visible:outline-2 focus-visible:outline-offset-2">
              <Image src={`/landing/${store}.webp`} alt={store === "apple" ? "App Store availability" : "Google Play availability"}
                unoptimized width={store === "apple" ? 180 : 176} height={60} className="rounded-[18px]" />
            </button>
          ))}
        </div>
      </div>
      {topic && (
        <Modal title={info[topic].title} open onClose={() => setTopic(null)} width="max-w-md">
          <p className="text-center leading-relaxed text-gray-800">{info[topic].body}</p>
          {topic === "Contact" ? (
            <a className="mt-5 block text-center text-primary-700 underline" href="https://github.com/realjosephajayi/PaySplit/issues">Open GitHub issues</a>
          ) : (
            <Link href="/sign-up" className="mt-5 block rounded-xl bg-primary-700 p-3 text-center text-white">Get Started</Link>
          )}
        </Modal>
      )}
    </div>
  );
}
