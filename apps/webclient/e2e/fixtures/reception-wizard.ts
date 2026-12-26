/** Fail an acknowledged batch partway through without bypassing RPC recording. */
export const installReceptionWizardFixture = () => {
  const view=window as any,original=view.__receptionFixture,params=new URLSearchParams(location.search);
  const state=view.__wizardFixture={createAttempts:0,failCreateAt:Number(params.get('wizard_fail_create_at')??0),failed:false};
  view.__receptionFixture=async(method:string,args:unknown)=>{
    const fail=method==='reception.endpoint.create'&&++state.createAttempts===state.failCreateAt&&!state.failed;
    if(fail){state.failed=true;view.__endpoints.failing.push(method);}
    try{
      const reply=await original(method,args);
      if(method==='reception.page.get' && reply.result && params.has('wizard_legacy'))delete reply.result.setup_retry_supported;
      if(method==='reception.endpoint.create' && reply.result && state.createAttempts===1 && params.has('wizard_lost_reply')){
        return {error:{code:'connection_lost',message:'The server reply was lost.'}};
      }
      return reply;
    }
    finally{if(fail)view.__endpoints.failing=view.__endpoints.failing.filter((m:string)=>m!==method);}
  };
};
