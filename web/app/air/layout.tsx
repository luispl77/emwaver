import type { ReactNode } from "react";

import { AirShell } from "@/components/emwaver/air/AirShell";
import "./air-theme.css";

// Apply the saved /air interface settings (useAirSettings) to <html> *before*
// the body paints, so a reload never flashes the default look before React
// hydrates. Runs inline during HTML parsing — it must stay tiny and dependency-
// free. Mirrors load()/clampOpacity + applyToRoot in useAirSettings.ts; keep the
// storage key, clamp range, and attribute names in sync.
const PREPAINT = `(function(){try{var r=localStorage.getItem('emwaver-air-settings');if(!r)return;var s=JSON.parse(r),e=document.documentElement;if(typeof s.opacity==='number')e.style.setProperty('--air-ui-alpha',String(Math.min(1,Math.max(0.5,s.opacity))));if(s.accent&&s.accent!=='blue')e.setAttribute('data-air-accent',s.accent);if(s.backdrop===false)e.setAttribute('data-air-backdrop','off');if(s.reduceMotion===true)e.setAttribute('data-air-motion','off');}catch(_){}})();`;

export default function AirLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: PREPAINT }} />
      <AirShell>{children}</AirShell>
    </>
  );
}
