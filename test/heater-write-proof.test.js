'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {HeaterWriteProof} = require('../lib/heater-write-proof');
const id = 'modbus.4.holdingRegisters.1000_Power';
const object = {type:'state',common:{type:'number',write:true,read:false},native:{poll:false,regType:'holdingRegs'}};

function harness() {
    let now=1000;
    const p=new HeaterWriteProof('ems.0',()=>now);p.configure(id,object);
    const command={val:0,ack:false,q:0,ts:1000,from:'system.adapter.ems.0'};
    const ack={val:null,ack:true,q:0,ts:1001,from:'system.adapter.modbus.4'};
    return {p,command,ack,advance:(ms=1)=>now+=ms,now:()=>now};
}

test('write-only reset receipt requires a current own command and the correct adapter reset',()=>{
    const h=harness();const token=h.p.begin(id,0);h.p.observe(id,h.command);h.advance();h.p.observe(id,h.ack);
    h.p.transportCompleted(id,token);
    assert.equal(h.p.zeroProof(id,h.ack).kind,'write-only-modbus-reset');
    assert.equal(h.p.zeroProof(id,{...h.ack,ts:1002}),null);
});

for(const scenario of ['no command event','foreign writer','wrong value','wrong ACK origin','undefined','bad q','no ACK','old ACK','future ACK','overlap','transport failure','metadata change','restart','unexplained later reset']) {
    test(`ambiguous write-only receipt never proves zero: ${scenario}`,()=>{
        const h=harness();const token=h.p.begin(id,0);
        if(scenario!=='no command event')h.p.observe(id,{...h.command,
            ...(scenario==='foreign writer'?{from:'system.adapter.javascript.0'}:{}),
            ...(scenario==='wrong value'?{val:3000}:{})});
        if(scenario==='overlap')h.p.begin(id,0);
        h.advance();
        const ack={...h.ack,...(scenario==='wrong ACK origin'?{from:'system.adapter.other.0'}:{}),
            ...(scenario==='undefined'?{val:undefined}:{}),...(scenario==='bad q'?{q:64}:{}),
            ...(scenario==='no ACK'?{ack:false}:{}),...(scenario==='old ACK'?{ts:1000}:{}),
            ...(scenario==='future ACK'?{ts:1002}:{})};
        h.p.observe(id,ack);
        h.p.transportCompleted(id,token);
        if(scenario==='transport failure')h.p.transportFailed(id,token);
        if(scenario==='metadata change')h.p.invalidate(id);
        if(scenario==='restart'){h.p.invalidate(id);h.p.configure(id,object);}
        if(scenario==='unexplained later reset')h.p.observe(id,{...ack,ts:1000});
        assert.equal(h.p.zeroProof(id,ack),null);
    });
}

test('a positive command receipt is never a zero proof',()=>{
    const h=harness();const token=h.p.begin(id,3000);h.p.observe(id,{...h.command,val:3000});
    h.advance();h.p.observe(id,h.ack);h.p.transportCompleted(id,token);
    assert.equal(h.p.zeroProof(id,h.ack),null);
});

test('metadata revalidation cannot clear uncertainty from an unresolved command',()=>{
    const h=harness();h.p.begin(id,3000);h.p.observe(id,{...h.command,val:3000});
    h.p.invalidate(id);h.p.configure(id,object);
    const token=h.p.begin(id,0);h.p.observe(id,h.command);h.advance();h.p.observe(id,h.ack);
    h.p.transportCompleted(id,token);
    assert.equal(h.p.zeroProof(id,h.ack),null);
});

test('delayed positive ACK while a zero overlaps cannot masquerade as a zero receipt',()=>{
    const h=harness();h.p.begin(id,3000);h.p.observe(id,{...h.command,val:3000});
    const token=h.p.begin(id,0);h.p.observe(id,h.command);h.advance();h.p.observe(id,h.ack);
    h.p.transportCompleted(id,token);
    assert.equal(h.p.zeroProof(id,h.ack),null);
});

for(const change of [{common:{...object.common,read:true}},{native:{...object.native,poll:true}},
    {common:{...object.common,write:false}},{native:{...object.native,regType:'inputRegs'}}]) {
    test(`only verified write-only holding-register metadata enables receipts: ${JSON.stringify(change)}`,()=>{
        const h=harness();h.p.configure(id,{...object,...change});assert.equal(h.p.begin(id,0),null);
    });
}

function complete(h,watts=0) {
    const token=h.p.begin(id,watts);
    h.p.observe(id,{...h.command,val:watts,ts:h.now()});
    h.advance();
    const ack={...h.ack,ts:h.now()};
    h.p.observe(id,ack);h.p.transportCompleted(id,token);
    return ack;
}

for(const order of ['reset first','transport first']) {
    test(`a correlated zero requires both independent completions: ${order}`,()=>{
        const h=harness();const token=h.p.begin(id,0);h.p.observe(id,h.command);
        if(order==='reset first') {h.advance();h.p.observe(id,h.ack);}
        else h.p.transportCompleted(id,token);
        assert.equal(h.p.zeroStatus(id,h.ack).status,'pending');
        assert.equal(h.p.zeroStatus(id,h.ack).episode,null);
        assert.equal(h.p.zeroProof(id,h.ack),null);
        if(order==='reset first')h.p.transportCompleted(id,token);
        else {h.advance();h.p.observe(id,h.ack);}
        assert.equal(h.p.zeroStatus(id,h.ack).status,'ready');
        assert.equal(h.p.zeroProof(id,h.ack).sequence,token.sequence);
    });
}

test('sequential zero refreshes keep one episode while every write needs its own reset and transport',()=>{
    const h=harness();let ack=complete(h);const first=h.p.zeroStatus(id,ack);
    for(let n=0;n<5;n++) {
        h.advance(5000);const token=h.p.begin(id,0);
        h.p.observe(id,{...h.command,ts:h.now()});
        const pending=h.p.zeroStatus(id,{...h.command,ts:h.now()});
        assert.equal(pending.status,'pending');
        assert.deepEqual(pending.episode,first.episode);
        assert.equal(pending.receipt.sequence,token.sequence-1);
        assert.equal(h.p.zeroProof(id,ack),null);
        h.advance();ack={...h.ack,ts:h.now()};h.p.observe(id,ack);
        assert.equal(h.p.zeroStatus(id,ack).status,'pending','reset alone cannot complete this refresh');
        h.p.transportCompleted(id,token);
        const current=h.p.zeroStatus(id,ack);
        assert.equal(current.status,'ready');
        assert.deepEqual(current.episode,first.episode);
        assert.equal(current.receipt.sequence,token.sequence);
        assert.equal(current.receipt.ackTs,h.now());
    }
});

test('a positive intermediate command ends the zero episode even when its later reset is NULL',()=>{
    const h=harness();const before=h.p.zeroStatus(id,complete(h)).episode;
    h.advance(5000);const positive=h.p.begin(id,2300);
    assert.equal(h.p.zeroStatus(id,h.ack).episode,null);
    h.p.observe(id,{...h.command,val:2300,ts:h.now()});h.advance();
    const ack={...h.ack,ts:h.now()};h.p.observe(id,ack);h.p.transportCompleted(id,positive);
    assert.equal(h.p.zeroProof(id,ack),null);
    h.advance(5000);const after=h.p.zeroStatus(id,complete(h));
    assert.equal(after.status,'ready');
    assert.notEqual(after.episode.sequence,before.sequence);
});

for(const firstMissing of ['reset','transport']) {
    test(`a second zero cannot hide overlap while the first ${firstMissing} is open`,()=>{
        const h=harness();complete(h);h.advance(5000);
        const token=h.p.begin(id,0);h.p.observe(id,{...h.command,ts:h.now()});
        if(firstMissing==='reset')h.p.transportCompleted(id,token);
        else {h.advance();h.p.observe(id,{...h.ack,ts:h.now()});}
        h.advance(5000);const ack=complete(h);
        const status=h.p.zeroStatus(id,ack);
        assert.equal(status.status,'blocked');
        assert.equal(status.reason,'overlapping-write');
        assert.equal(status.episode,null);
        assert.equal(h.p.zeroProof(id,ack),null);
    });
}

for(const fault of ['transport error','foreign reset','invalid quality','metadata invalidation']) {
    test(`a zero episode cannot borrow its completed proof after ${fault}`,()=>{
        const h=harness();complete(h);h.advance(5000);
        const token=h.p.begin(id,0);h.p.observe(id,{...h.command,ts:h.now()});h.advance();
        const ack={...h.ack,ts:h.now()};
        if(fault==='transport error') {h.p.observe(id,ack);h.p.transportFailed(id,token);}
        if(fault==='foreign reset')h.p.observe(id,{...ack,from:'system.adapter.javascript.0'});
        if(fault==='invalid quality')h.p.observe(id,{...ack,q:64});
        if(fault==='metadata invalidation')h.p.invalidate(id);
        h.p.configure(id,object);h.advance(5000);const later=complete(h);
        assert.equal(h.p.zeroStatus(id,later).status,'blocked');
        assert.equal(h.p.zeroStatus(id,later).episode,null);
        assert.equal(h.p.zeroProof(id,later),null);
    });
}


test('a transported identical pending command can be reused but stays unconfirmed until its actual reset', () => {
    const h = harness();const token = h.p.begin(id, 0);h.p.observe(id, h.command);
    assert.equal(h.p.pendingRefresh(id, 0, h.command), null, 'an incomplete transport cannot be reused');
    h.p.transportCompleted(id, token);h.advance(5000);
    const reused = h.p.pendingRefresh(id, 0, h.command);
    assert.equal(reused.coalesced, true);
    assert.equal(reused.transportCompletedAt, 1000);
    assert.equal(h.p.sequence, token.sequence, 'reuse creates neither another command nor another receipt');
    assert.equal(h.p.zeroStatus(id, h.command).status, 'pending');
    const ack = {...h.ack, ts: h.now()};h.p.observe(id, ack);
    assert.equal(h.p.pendingRefresh(id, 0, ack), null);
    assert.equal(h.p.zeroStatus(id, ack).status, 'ready');
});

for (const fault of ['changed value', 'changed ACK', 'changed origin', 'changed timestamp', 'bad quality',
    'metadata invalidated', 'ambiguous command', 'time reversal', 'timeout']) {
    test(`pending refresh reuse does not hide uncertainty: ${fault}`, () => {
        const h = harness();const token = h.p.begin(id, 3000);
        const command = {...h.command, val: 3000};h.p.observe(id, command);h.p.transportCompleted(id, token);
        let watts = 3000;
        if (fault === 'changed value') watts = 0;
        if (fault === 'changed ACK') command.ack = true;
        if (fault === 'changed origin') command.from = 'system.adapter.javascript.0';
        if (fault === 'changed timestamp') command.ts++;
        if (fault === 'bad quality') command.q = 64;
        if (fault === 'metadata invalidated') h.p.invalidate(id);
        if (fault === 'ambiguous command') h.p.transportFailed(id, token);
        if (fault === 'time reversal') h.advance(-1);
        if (fault === 'timeout') h.advance(15001);
        assert.equal(h.p.pendingRefresh(id, watts, command), null);
    });
}

for (const value of [null, 0]) {
    test(`#624 only the observed ACK can be replayed or read from cache: ${value}`, () => {
        const h = harness();
        const token = h.p.begin(id, 0);
        h.p.observe(id, h.command);
        h.advance();
        const ack = {...h.ack, val: value};
        h.p.observe(id, ack);
        h.p.observe(id, {...ack});
        assert.equal(h.p.zeroStatus(id, ack).status, 'pending');
        h.p.transportCompleted(id, token);
        h.p.observe(id, {...ack});
        assert.equal(h.p.zeroStatus(id, ack).status, 'ready');
        const other = {...ack, val: value === null ? 0 : null};
        assert.equal(h.p.zeroStatus(id, other).reason, 'current-reset-mismatch');
        assert.equal(h.p.zeroProof(id, undefined), null);
        h.p.observe(id, other);
        assert.equal(h.p.zeroStatus(id, ack).reason, 'unexplained-reset');
    });
}

for (const val of [3000, 0.1, '0', false, undefined, NaN]) {
    test(`#624 a zero command rejects ${typeof val} ${String(val)} without coercion`, () => {
        const h = harness();
        const token = h.p.begin(id, 0);
        h.p.observe(id, h.command);
        h.p.transportCompleted(id, token);
        h.advance();
        h.p.observe(id, {...h.ack, val});
        assert.equal(h.p.zeroStatus(id, h.ack).reason, 'unmatched-reset');
        h.advance();
        h.p.observe(id, {...h.ack, val: 0, ts: h.now()});
        assert.equal(h.p.zeroProof(id, {...h.ack, val: 0, ts: h.now()}), null);
    });
}

test('#624 a numeric positive receipt cannot be followed by a weaker null stop receipt', () => {
    const h = harness();
    h.ack.val = 3000;
    const positive = complete(h, 3000);
    assert.equal(h.p.zeroStatus(id, positive).reason, 'no-zero-command');
    h.advance(5000);
    h.ack.val = null;
    const stop = complete(h);
    assert.equal(h.p.zeroStatus(id, stop).reason, 'unmatched-reset');
});

test('#624 inconsistent duplicate before transport completion cannot change receipt type', () => {
    const h = harness();
    const token = h.p.begin(id, 0);
    h.p.observe(id, h.command);
    h.advance();
    h.p.observe(id, h.ack);
    const changed = {...h.ack, val: 0};
    h.p.observe(id, changed);
    h.p.transportCompleted(id, token);
    assert.equal(h.p.zeroStatus(id, changed).reason, 'unmatched-reset');
});

for (const val of [0, 3000]) {
    test(`#624 late numeric ACK ${val} cannot settle overlapping positive and zero writes`, () => {
        const h = harness();
        const positive = h.p.begin(id, 3000);
        h.p.observe(id, {...h.command, val: 3000});
        h.p.transportCompleted(id, positive);
        h.advance(5000);
        const zero = h.p.begin(id, 0);
        h.p.observe(id, {...h.command, ts: h.now()});
        h.p.transportCompleted(id, zero);
        h.advance();
        h.p.observe(id, {...h.ack, val, ts: h.now()});
        h.advance();
        const ack = {...h.ack, val: 0, ts: h.now()};
        h.p.observe(id, ack);
        assert.equal(h.p.zeroStatus(id, ack).reason, 'overlapping-write');
        assert.equal(h.p.zeroProof(id, ack), null);
    });
}

for (const [fault, override] of [
    ['wrong adapter', {from: 'system.adapter.modbus.3'}],
    ['same time as command', {ts: 1000}],
    ['future time', {ts: 1002}],
    ['bad quality', {q: 64}],
]) {
    test(`#624 exact numeric echo does not excuse ${fault}`, () => {
        const h = harness();
        const token = h.p.begin(id, 0);
        h.p.observe(id, h.command);
        h.p.transportCompleted(id, token);
        h.advance();
        const ack = {...h.ack, val: 0, ...override};
        h.p.observe(id, ack);
        assert.equal(h.p.zeroStatus(id, ack).status, 'blocked');
    });
}

test('#624 a stale numeric zero is not a receipt for a positive command', () => {
    const h = harness();
    h.ack.val = 0;
    const stale = complete(h, 3000);
    assert.equal(h.p.zeroStatus(id, stale).reason, 'unmatched-reset');
    h.advance(5000);
    assert.equal(h.p.zeroProof(id, complete(h)), null);
});
