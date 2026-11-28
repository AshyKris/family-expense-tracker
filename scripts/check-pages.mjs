// Use only public browser configuration. Never print keys or response bodies.
import { readFileSync } from 'node:fs';
const {projectUrl:url,publishableKey:key} = JSON.parse(readFileSync(new URL('../config/pages.json',import.meta.url)));
if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url) || !/^sb_publishable_[\w-]+$/.test(key)) {
  throw Error('Check projectUrl and publishableKey in config/pages.json. Use a public sb_publishable_ key.');
}
const endpoint = new URL('/rest/v1/',url);
const headers = {apikey:key};
// Some projects limit the OpenAPI document to service_role. Check the tables
// individually using an anonymous client without fetching any records.
for (const table of ['families','family_members','family_key_checks','expense_revisions','budget_revisions','category_revisions','icon_revisions']) {
  const result = await fetch(new URL(table+'?select=*&limit=0',endpoint),{headers,signal:AbortSignal.timeout(15000)});
  const body = await result.json().catch(()=>({}));
  if (![401,403].includes(result.status) || body.code !== '42501') {
    throw Error('Expected anonymous access to be denied by database grants on '+table+' (HTTP '+result.status+'). Check Data API, exposed schemas, public key and grants.');
  }
}
console.log('Data API reachable; anonymous table access denied for all tracker tables.');
