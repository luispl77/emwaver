import { SignalLibraryBrowser } from "@/components/emwaver/signal/SignalLibraryBrowser";

// The account-backed signal library. The browser itself is a client component and
// reads the shared device context from the /air layout provider.
export default function AirLibraryPage() {
  return (
    <div className="air-workspace">
      <SignalLibraryBrowser />
    </div>
  );
}
