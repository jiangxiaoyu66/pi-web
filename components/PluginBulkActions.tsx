import { useRef, useState } from 'react';
import { useI18n } from '@/hooks/useI18n';
import { displayBulkPackages } from '@/lib/plugin-bulk-display';
import { readJsonOrThrow } from '@/lib/fetch-json';
import type { PluginsResponse, PluginsBulkResponse } from '@/lib/api-types';
import type { PluginDisplayState } from '@/lib/plugin-display-file';
export function PluginBulkActions({cwd, disabled, onBusy, onReload}: {cwd: string; disabled: boolean; onBusy: (busy: boolean) => void; onReload: () => Promise<void>}) {
 const {t} = useI18n(); const guard = useRef(false); const [status,setStatus] = useState('');
 async function run(enable: boolean) {
  if(disabled || guard.current) return;
  guard.current=true; onBusy(true); setStatus('');
  try {
   // Fail closed: no cached labels, no guessed membership, no project mutation.
   const metadata = await readJsonOrThrow<PluginDisplayState>(await fetch(`/api/plugins/display?cwd=${encodeURIComponent(cwd)}`));
   const plugins = await readJsonOrThrow<PluginsResponse>(await fetch(`/api/plugins?cwd=${encodeURIComponent(cwd)}`));
   const packages = displayBulkPackages(plugins.packages,metadata,enable);
   if (!packages.length) { setStatus(t('plugins.bulkNone')); return; }
   if (!window.confirm(`${t('plugins.bulkScope')}\n${packages.map(p=>p.source).join('\n')}`)) return;
   const confirmedMetadata = await readJsonOrThrow<PluginDisplayState>(await fetch(`/api/plugins/display?cwd=${encodeURIComponent(cwd)}`));
   if (JSON.stringify(displayBulkPackages(plugins.packages,confirmedMetadata,enable)) !== JSON.stringify(packages)) throw Error(t('plugins.displayError'));
   const result = await readJsonOrThrow<PluginsBulkResponse>(await fetch('/api/plugins',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({cwd,action:enable?'enable':'disable',packages})}));
   const errors = result.results.filter(r=>r.error);
   setStatus(errors.length ? errors.map(r=>`${r.source}: ${r.error}`).join('\n') : t('plugins.bulkDone'));
   await onReload();
  } catch(e) { setStatus((e as Error).message); }
  finally {guard.current=false; onBusy(false);}
 }
 return <section className="plugin-bulk-toolbar" aria-label={t('plugins.bulkTitle')}>
  <details><summary>{t('plugins.bulkTitle')}</summary><p>{t('plugins.bulkScope')}</p>
  <div className="plugin-bulk-buttons">
  <button type="button" disabled={disabled} onClick={()=>void run(true)}>{t('plugins.bulkEnable')}</button>
  <button type="button" disabled={disabled} onClick={()=>void run(false)}>{t('plugins.bulkDisable')}</button>
  </div></details>
  {status && <p role="status" style={{whiteSpace:'pre-wrap'}}>{status}</p>}
 </section>;
}
