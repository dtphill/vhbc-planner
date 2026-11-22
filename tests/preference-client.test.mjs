import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {createPreferenceQueue} from '../public/preference-queue.js';
import {runPreferenceClientChecks} from './preference-client.checks.mjs';
test('preference client patches controls, invalidates visible plans and preserves retry identity',async()=>{
  const source=await readFile(new URL('../public/preference-client.js',import.meta.url),'utf8');
  const factory=new Function('createPreferenceQueue','document','window','CustomEvent','crypto',source.replace(/^import[^\n]*\n/,'').replace('export function','function')+';return createPreferenceClient;');
  await runPreferenceClientChecks((...args)=>factory(createPreferenceQueue,...args));
});
