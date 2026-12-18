import { CalendarCheck, Gauge, Headphones, Languages, MessageCircle, PhoneIncoming } from "lucide-react";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";

const features = [
  { icon: Languages, title: "Hindi, English, Hinglish", body: "Callers switch languages mid-sentence. The agent follows and answers in kind." },
  { icon: Gauge, title: "Sub-second replies", body: "Streaming speech-to-text, a fast model and sentence-level speech keep turns under a second." },
  { icon: CalendarCheck, title: "Books real appointments", body: "Checks your business hours and Google Calendar, then books the slot while the caller is on the line." },
  { icon: MessageCircle, title: "WhatsApp confirmations", body: "Sends the booking details to the caller on WhatsApp as soon as the call ends." },
  { icon: Headphones, title: "Listen in and take over", body: "Watch live transcripts, listen to any call and take over from the AI with one click." },
  { icon: PhoneIncoming, title: "Every call analysed", body: "Intent, sentiment, lead score and follow-ups land in your dashboard and your CRM webhook." },
];

const sample = [
  { who: "Caller", text: "Hello, kal shaam ko haircut ka slot milega kya?" },
  { who: "Vaani", text: "Ji bilkul! Kal shaam 5 baje aur 6:30 baje dono free hain. Aapko kaunsa time theek rahega?" },
  { who: "Caller", text: "6:30 is perfect. Naam Priya hai." },
  { who: "Vaani", text: "Done, Priya ji. Kal 6:30 baje haircut book ho gaya. Confirmation WhatsApp pe bhej rahi hoon." },
];

export default function Landing() {
  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <Logo />
        <nav className="flex items-center gap-2">
          <Link href="/login">
            <Button variant="ghost">Log in</Button>
          </Link>
          <Link href="/register">
            <Button>Start free</Button>
          </Link>
        </nav>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl items-center gap-12 px-6 pb-20 pt-12 lg:grid-cols-[1.1fr_1fr]">
          <div>
            <p className="mb-4 inline-block rounded-full bg-marigold-300/40 px-3 py-1 text-xs font-medium text-stone-800">
              30 free minutes when you sign up
            </p>
            <h1 className="font-display text-5xl font-semibold leading-[1.05] text-stone-900 md:text-6xl">
              A front desk that never misses a call.
            </h1>
            <p className="mt-6 max-w-xl text-lg text-stone-600">
              Vaani answers your business phone in the language your customers speak. It handles questions from your price list, books
              appointments and hands the call to you when it should.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/register">
                <Button size="lg">Build your agent</Button>
              </Link>
              <Link href="/login">
                <Button size="lg" variant="outline">
                  I have an account
                </Button>
              </Link>
            </div>
          </div>

          <div className="rounded-2xl border border-stone-200 bg-white p-6 shadow-lg shadow-brand-900/5">
            <div className="mb-4 flex items-center justify-between text-xs text-stone-500">
              <span className="flex items-center gap-2">
                <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" /> Live call · Glow Salon, Indiranagar
              </span>
              <span>avg reply 0.8 s</span>
            </div>
            <ul className="space-y-3">
              {sample.map((m, i) => (
                <li key={i} className={m.who === "Vaani" ? "flex justify-end" : "flex"}>
                  <span
                    className={
                      m.who === "Vaani"
                        ? "max-w-[85%] rounded-2xl rounded-br-sm bg-brand-700 px-4 py-2 text-sm text-white"
                        : "max-w-[85%] rounded-2xl rounded-bl-sm bg-stone-100 px-4 py-2 text-sm text-stone-800"
                    }
                  >
                    {m.text}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="border-t border-stone-200 bg-white py-20">
          <div className="mx-auto grid max-w-6xl gap-8 px-6 md:grid-cols-3">
            {features.map((f) => (
              <div key={f.title}>
                <f.icon className="mb-3 h-6 w-6 text-brand-600" />
                <h3 className="font-display text-lg font-semibold text-stone-900">{f.title}</h3>
                <p className="mt-1 text-sm text-stone-600">{f.body}</p>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="mx-auto max-w-6xl px-6 py-8 text-xs text-stone-500">Prepaid per-minute billing in ₹. No setup fee.</footer>
    </div>
  );
}
