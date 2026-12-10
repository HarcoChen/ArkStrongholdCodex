// Real stdio smoke against a throwaway 0.4.2 server, no credentials or production rooms.
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

const origin='http://127.0.0.1:18847';
const health=await (await fetch(origin+'/healthz',{signal:AbortSignal.timeout(3000)})).json();
assert.equal(health.app,'0.4.2','Expected the upstream v0.4.2 local test server');
const tmp=await mkdtemp(join(tmpdir(),'ark-v042-smoke-'));
const transport=new StdioClientTransport({
  command:process.execPath,args:[fileURLToPath(new URL('../dist/mcp.mjs',import.meta.url))],stderr:'pipe',
  env:{ARK_AGENT_URL:'ws://127.0.0.1:18847/ws',ARK_AGENT_NAME:'MCP test',ARK_AGENT_CONFIG_FILE:join(tmp,'client.json')},
});
const client=new Client({name:'ark-v042-smoke',version:'1'});
async function tool(name,args={}) {
  const result=await client.callTool({name,arguments:args},undefined,{timeout:65000});
  const value=result.content[0].text;
  assert.equal(Boolean(result.isError),false,value);
  return value;
}
async function act(view,action) {
  const revision=Number(view.match(/本地快照rev=(\d+)/)?.[1]);
  assert.ok(Number.isInteger(revision),'Expected a fresh revision');
  const next=await tool('ark_act',{revision,steps:[{action,reason:'local compatibility smoke'}]});
  assert.ok(next.includes('✓ '+action.type),next);
  return next;
}
try {
  await client.connect(transport);
  const start=await tool('ark_start',{roomCode:''});
  try {
    assert.match(start,/INFO_CHECK/);
    assert.match(start,/"stage":"act2autochess/);
    const draft=await act(start,{type:'confirm'});
    assert.match(draft,/BAND_DRAFT/);
    const bandId=draft.match(/^策略: ([^:；]+):/m)?.[1];
    assert.ok(bandId,'Expected at least one visible band choice');
    const prep=await act(draft,{type:'band',bandId});
    assert.match(prep,/第1轮 PREP/);
    const next=await act(prep,{type:'ready'});
    assert.match(next,/第2轮 PREP/);
    const combat=JSON.parse(await tool('ark_combat',{scope:'last'}));
    assert.equal(combat.status,'available');
    assert.equal(combat.round,1);
    assert.ok(combat.battles.some(battle=>battle.available),'Expected a locally simulated battle');
    console.log('combat coverage',JSON.stringify(combat.battles.map(({available,complete,reason})=>({available,complete,reason}))));
  } finally {
    assert.equal(JSON.parse(await tool('ark_finish')).status,'left');
  }
  console.log('v0.4.2 stdio smoke: opened vanilla act2autochess, settled one round, read combat, left room');
} finally {
  await client.close();
  await rm(tmp,{recursive:true,force:true});
}
