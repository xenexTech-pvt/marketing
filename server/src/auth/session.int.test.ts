import {it,expect} from 'vitest';
import {testDb} from '../../test/helpers.ts';
import {firstOwner} from '../../scripts/owner.ts';
import {createApp} from '../app.ts';
import {auth} from './index.ts';
import {outbox} from './mailer.ts';
import {randomUUID} from 'node:crypto';

it('bootstraps once, resets by email and invites a viewer with a real session',async()=>{
 const t=await testDb();
 try{
 const brandId=await t.makeBrand('Test');
 const email='owner@example.test';
 const password=randomUUID();
 await firstOwner(email,'Owner');
 await expect(firstOwner(email,'Second')).rejects.toThrow();
 await auth().api.requestPasswordReset({body:{email,redirectTo:'/reset-password'}});
 const token=outbox.at(-1)!.text.match(/reset-password\/([^?\s]+)/)![1]!;
 await auth().api.resetPassword({body:{token,newPassword:password}});
 await expect(auth().api.resetPassword({body:{token,newPassword:password}})).rejects.toThrow();
 const res=await auth().api.signInEmail({body:{email,password},asResponse:true});
 const app=createApp();
 const cookie=(r:Response)=>r.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
 const send=(path:string,body:object,c='')=>app.request('/api/'+path,{method:'POST',headers:{cookie:c,'content-type':'application/json'},body:JSON.stringify(body)});
 const invite=await send('people/invitations',{email:'viewer@example.test',role:'member',grants:[{brandId,role:'viewer'}]},cookie(res));
 expect(invite.status).toBe(201);
 const accepted=await send('invitations/'+(await invite.json() as {id:string}).id+'/accept',{name:'Viewer',password});
 expect(accepted.status).toBe(200);
 expect((await app.request('/api/brands/'+brandId,{headers:{cookie:cookie(accepted)}})).status).toBe(200);
 expect((await send('brands/'+brandId+'/archive',{},cookie(accepted))).status).toBe(403);
 }finally{await t.close()}
});
