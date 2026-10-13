import type { Metadata } from "next";
import HomeLanding from "@/components/emwaver/HomeLanding";

export const metadata: Metadata = {
  title: "About EMWaver Lab",
  description:
    "Describe the electronics you want, plug in an Arduino, ESP32 or STM32, and EMWaver SI writes the firmware and the app and flashes it from your browser.",
};

// emwaver.ai/ is the Lab itself (the host sends "/" to the Lab's process), so the
// explanation of what it is lives here.
export default function AboutPage() {
  return <HomeLanding />;
}
