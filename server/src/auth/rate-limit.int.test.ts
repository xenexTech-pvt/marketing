import {it,expect} from 'vitest';
import {testDb} from '../../test/helpers.ts';
import {createApp} from '../app.ts';

it('rate-limits sign-in by the proxy-set client address, not by a spoofable X-Forwarded-For',async()=>{
 const t=await testDb();
 try{
 const app=createApp();
 const attempt=(headers:Record<string,string>)=>app.request('/api/auth/sign-in/email',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify({email:'nobody@example.test',password:'wrong-password-123'})});
 let last=0;
 for(let i=0;i<10;i++)last=(await attempt({'x-real-ip':'203.0.113.9','x-forwarded-for':`198.51.100.${i}`})).status;
 expect(last).not.toBe(429);
 // The same client again, with yet another forged forwarded address: still the same bucket, now full.
 expect((await attempt({'x-real-ip':'203.0.113.9','x-forwarded-for':'198.51.100.250'})).status).toBe(429);
 // A different real address has its own bucket.
 expect((await attempt({'x-real-ip':'203.0.113.10'})).status).not.toBe(429);
 }finally{await t.close()}
});
