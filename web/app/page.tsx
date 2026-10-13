import HomeLanding from "@/components/emwaver/HomeLanding";

// Never served at emwaver.ai/: the host routes "/" to the Lab (lib/emwaver/lab.ts).
// Kept so the static export still has an index, the same page as /about.
export default function HomePage() {
  return <HomeLanding />;
}
