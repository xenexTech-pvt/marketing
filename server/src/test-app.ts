import {createApp as app} from './app.ts';
import {currentTenantId} from './db/tenant.ts';
export {OPENAPI_INFO} from './app.ts';
export const createApp = () => app(async()=>({tenantId:await currentTenantId(),userId:'fixture',email:'owner@example.test',name:'Fixture',isOwner:true,brandRoles:{}}));
