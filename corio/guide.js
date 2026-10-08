// Visit/click ping for Corio guide pages, same mechanism as /corio/ landing.
// Events must stay in the analytics_events RLS allowlist (landing_viewed, landing_click).
(function(){
  var SB="https://bflphlugwtzlobsvhhot.supabase.co";
  var KEY="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJmbHBobHVnd3R6bG9ic3ZoaG90Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTM0NzIwODQsImV4cCI6MjA2OTA0ODA4NH0.skul2bpkHg_TyP5JmtBBqRm3i2KG-E8-4IO4h4mcRP0";
  var page=document.documentElement.getAttribute("data-page")||"guide";
  var q=new URLSearchParams(location.search);
  var src=(q.get("src")||q.get("utm_source")||document.referrer.replace(/^https?:\/\//,"").split("/")[0]||"direct").slice(0,40);
  var id=null;
  try{ id=localStorage.getItem("corio_lid"); if(!id){id=(crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random().toString(16).slice(2));localStorage.setItem("corio_lid",id);} }catch(e){ id="anon"; }
  function ping(ev,extra){
    try{
      var body=JSON.stringify({event:ev,distinct_id:"web_"+id,properties:Object.assign({src:src,page:page,lang:navigator.language,ua_mobile:/iPhone|iPad/.test(navigator.userAgent)},extra||{})});
      fetch(SB+"/rest/v1/analytics_events",{method:"POST",keepalive:true,headers:{"Content-Type":"application/json",apikey:KEY,Authorization:"Bearer "+KEY,Prefer:"return=minimal"},body:body}).catch(function(){});
    }catch(e){}
  }
  ping("landing_viewed");
  Array.prototype.forEach.call(document.querySelectorAll("a[data-cta]"),function(a){
    a.addEventListener("click",function(){ping("landing_click",{cta:a.getAttribute("data-cta")});});
  });
})();
