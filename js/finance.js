// ═══════════════════════════════════════════
// FINANCE.JS — Petty Cash & Accounts
// ═══════════════════════════════════════════

// ── PETTY CASH ────────────────────────────────────────────
var PC_LIMIT=50;
function pcShowMore(n){ PC_LIMIT+=(n||50); pcRenderList(); }
var PC_IN=[], PC_EXP=[], PC_EMPS=[], PC_PROJS=[], PC_ACTIVE=null, PC_CAT='all';
var PC_SITE_TAB='all';
// Date-range filter — 'all'|'today'|'week'|'month'|'year'|'custom'.
// PC_DATE_FROM/TO (plain 'YYYY-MM-DD' strings) only matter when
// PC_DATE_FILTER==='custom'. Applied to the All/Cash In/Expenses entry
// list (pcRenderList) AND the Total Funded/Total Spent/Balance cards
// (pcRefresh) — picking "Today" shows today's funded/spent/net, same
// period as the list beneath it. Same PC_SITE_TAB precedent is why By
// Employee stays unfiltered by date: it shows each employee's running
// balance, which a date-filtered partial net would misrepresent as
// "the balance".
var PC_DATE_FILTER='all', PC_DATE_FROM=null, PC_DATE_TO=null;
// null = not yet defaulted this session; 'all' or a specific empId once
// set. initPettyCash() defaults this to the logged-in user's own record
// the first time the screen loads, without re-defaulting on every
// refresh after a save (see initPettyCash for why).
var PC_EMP_FILTER=null;

// Holds the in-progress "Scan & Pay" expense (see dashScanAndPay below)
// between the moment the person is sent to their UPI app and the
// moment they come back to confirm the UTR — nothing is saved to the
// database until that confirmation, so a plain JS variable is enough.
var PC_PENDING_PAY=null;
var PC_PAYOUT_BADGE={
  pending:   ['#FEF3C7','#B45309','⏳ Tap to add UTR'],
  processing:['#DBEAFE','#1D4ED8','⏳ Processing'],
  success:   ['#D1FAE5','#047857','✓ Paid via UPI'],
  failed:    ['#FFE4E6','#E11D48','✕ Payout failed']
};

// A UPI payout's final status (success/failed) only arrives later, out
// of band, via the Cashfree webhook updating the database directly —
// nothing on screen tells this tab that happened. Rather than make
// someone hard-refresh to see it, poll the handful of still-settling
// entries every few seconds and patch just the list when one changes.
// Starts itself (pcStartPayoutPoll) whenever there's something to
// watch, and stops itself once nothing is left pending/processing or
// the person has navigated away from Petty Cash — so it never runs
// unnecessarily in the background on other screens.
var PC_POLL_TIMER=null;
function pcStartPayoutPoll(){
  if(PC_POLL_TIMER) return;
  PC_POLL_TIMER=setInterval(async function(){
    if(typeof currentApp!=='undefined' && currentApp!=='petty-cash'){
      clearInterval(PC_POLL_TIMER);PC_POLL_TIMER=null;return;
    }
    var watching=PC_EXP.filter(function(e){return e.payout_status==='pending'||e.payout_status==='processing';});
    if(!watching.length){clearInterval(PC_POLL_TIMER);PC_POLL_TIMER=null;return;}
    try{
      var ids=watching.map(function(e){return e.id;});
      var fresh=await sbFetch('petty_cash_expenses',{select:'id,payout_status,payout_utr,payout_failure_reason',filter:'id=in.('+ids.join(',')+')'});
      if(!Array.isArray(fresh))return;
      var changed=false;
      fresh.forEach(function(f){
        var row=PC_EXP.find(function(e){return e.id===f.id;});
        if(row && row.payout_status!==f.payout_status){
          row.payout_status=f.payout_status;row.payout_utr=f.payout_utr;row.payout_failure_reason=f.payout_failure_reason;
          changed=true;
        }
      });
      if(changed && typeof pcRenderList==='function') pcRenderList();
    }catch(e){/* silent — next tick just retries */}
  },5000);
}

// Seed list only — live categories come from the Master Registry via
// pcCats(), so a new head can be added without a code change.
var PC_CATS=[]; // no built-in heads: they come from Master Registry
function pcCats(){
  if(typeof CAT_DATA!=='undefined' && CAT_DATA && Array.isArray(CAT_DATA.pettycash)){
    var live=CAT_DATA.pettycash.filter(function(c){return c.active;}).map(function(c){return c.name;});
    if(live.length) return live;
  }
  return PC_CATS;
}

async function initPettyCash(){
  var cont=document.getElementById('pc-main');if(!cont)return;
  cont.innerHTML='<div style="text-align:center;padding:40px;color:var(--text3);">⏳ Loading...</div>';
  try{
    // The expense categories come from Master Registry; they were only loaded when the registry
    // screen was opened, so the dropdown was empty until then.
    try{
      if(typeof loadCategories==='function' && !(typeof CAT_DATA!=='undefined' && CAT_DATA && CAT_DATA.pettycash && CAT_DATA.pettycash.length)) await loadCategories();
    }catch(e){ console.warn('categories not loaded',e); }
    var[cashIn,expenses,emps,projs]=await Promise.all([
      sbFetchAll('petty_cash_in',{select:'*',order:'created_at.desc'}),
      sbFetchAll('petty_cash_expenses',{select:'*',order:'date.desc'}),
      sbFetch('employees',{select:'id,emp_id,first_name,last_name,department',filter:'status=eq.active',order:'first_name.asc'}),
      sbFetch('projects',{select:'id,name,short_name,contract_value',order:'name.asc'}),
    ]);
    PC_IN=Array.isArray(cashIn)?cashIn:[];
    PC_EXP=Array.isArray(expenses)?expenses:[];
    PC_EMPS=Array.isArray(emps)?emps.map(function(e){return {id:e.id,empId:e.emp_id,name:((e.first_name||'')+' '+(e.last_name||'')).trim(),dept:e.department||''};}):[];
    PC_PROJS=Array.isArray(projs)?projs:[];
    // Petty cash follows the same project scope as everything else — both
    // the site list and the expense rows, so totals match what is listed.
    if(typeof scopeProjects==='function') PC_PROJS=scopeProjects(PC_PROJS);
    if(typeof scopeRows==='function' && typeof userProjectIds==='function' && userProjectIds()){
      PC_EXP=scopeRows(PC_EXP,{nameField:'project'});
    }
    // Employee Data Visibility ("Self"/"Department"/"All", set per
    // employee or role in Access Control) previously had no effect here —
    // Site Cash Manager fetched and showed every active employee's name
    // and funding/expense records regardless of that setting. Scope the
    // employee list driving the picker/"By Employee" view AND the
    // underlying cash-in/expense rows together, the same way Salary and
    // Attendance already do via empScoped/salScoped, so a "Self Only"
    // employee only ever sees their own petty cash records here.
    if(typeof empScoped==='function' && Array.isArray(emps)){
      var pcAllowedIds={};
      empScoped(emps).forEach(function(e){ pcAllowedIds[e.id]=1; if(e.emp_id) pcAllowedIds[e.emp_id]=1; });
      PC_EMPS=PC_EMPS.filter(function(e){ return pcAllowedIds[e.id]||pcAllowedIds[e.empId]; });
      PC_IN=PC_IN.filter(function(i){ return pcAllowedIds[i.emp_id]; });
      PC_EXP=PC_EXP.filter(function(e){ return pcAllowedIds[e.emp_id]; });
    }
    // Office expenses (the synthetic non-site entry) are company overhead:
    // admins see all of them, everyone else only the ones recorded against
    // their own employee record. Expenses that include a real site stay
    // governed by the normal project/employee scoping above.
    var pcIsAdmin=String((currentUser&&currentUser.role)||'').trim().toLowerCase()==='admin';
    if(!pcIsAdmin){
      var pcMe=currentUser||{};
      PC_EXP=PC_EXP.filter(function(x){
        var ids=[]; try{ ids=x.project_ids?JSON.parse(x.project_ids):[]; }catch(err){}
        var officeOnly = ids.length ? ids.every(function(i){return String(i)==='office';})
                                    : String(x.project||'').trim().toLowerCase()==='office';
        if(!officeOnly) return true;
        return x.emp_id===pcMe.empId || x.emp_id===pcMe.id;
      });
    }
    // Default the employee filter to "myself" the first time this screen
    // loads in a session — not on every re-fetch after a save (initPettyCash
    // runs again after funding/recording/confirming an entry), which would
    // otherwise snap an admin's manual "All Employees"/someone-else filter
    // back to their own name after every entry they add. Falls back to
    // 'all' for a pure admin login with no employees row of their own
    // (doLoginInner's "could be admin" fallback) — there's no "myself" to
    // default to in that case.
    if(PC_EMP_FILTER===null){
      var myPcRec=pcMyEmpRec();
      PC_EMP_FILTER = myPcRec ? myPcRec.empId : 'all';
    }
    pcRefresh();
    pcStartPayoutPoll();
  }catch(e){console.error('initPettyCash:',e);if(cont)cont.innerHTML='<div style="text-align:center;padding:40px;color:var(--red);">Error loading petty cash data</div>';}
}

// The logged-in user's own row in PC_EMPS, if they have one — used to
// default the employee filter (initPettyCash) and the "Employee" picker
// on the Fund/Record forms (pcOpenCashIn/pcOpenExpense) to themselves,
// since that's who's filling the form in the overwhelming majority of
// cases. Returns undefined for a pure admin login with no employees row
// of its own (doLoginInner's "could be admin" fallback).
function pcMyEmpRec(){
  return PC_EMPS.find(function(e){ return currentUser && (e.id===currentUser.id || (currentUser.empId && e.empId===currentUser.empId)); });
}
function pcMyEmpId(){ var e=pcMyEmpRec(); return e?e.empId:''; }

// ── 5-MINUTE SELF-EDIT WINDOW ────────────────────────────────────────
// Lets someone who doesn't hold full Petty Cash delete rights, or the
// unconditional "Edit Entry (Any Time)" edit grant, still fix/remove an
// entry they JUST made, for a short window afterwards — granted per
// employee/role in Access Control as "Edit/Delete Own (5 min)"
// (petty-cash.self_5min), on top of (not instead of) the existing
// edit_entry/delete permissions. Expires on its own: past 5 minutes
// since created_at, this returns false and the Edit/Delete controls
// simply stop being rendered for that one entry next time the list
// re-renders (tab switch, save, reopening the screen) — there's no live
// countdown ticking the button away mid-view.
function pcWithinSelfWindow(item){
  if(!item || !item.emp_id || !item.created_at) return false;
  var myId=pcMyEmpId();
  if(!myId || item.emp_id!==myId) return false;
  var age=Date.now()-new Date(item.created_at).getTime();
  return age>=0 && age<=5*60*1000;
}
function pcCanEditEntry(item){
  if(typeof canAccess!=='function') return true;
  // Plain 'edit' only controls whether NEW entries can be entered (the
  // Fund Employee/Record Expense buttons, gated separately where those
  // are rendered) — it does NOT by itself unlock editing an entry that
  // already exists. That's "Edit Entry (Any Time)" (petty-cash.edit_entry)
  // below, a deliberately separate grant, so an admin can let someone
  // record entries without also giving them free rein to alter anything
  // already saved, and vice versa. Without edit_entry, the only way to
  // edit an existing entry is the 5-minute self-window beneath it.
  if(canAccess('petty-cash','edit_entry')) return true;
  return !!(canAccess('petty-cash','self_5min') && pcWithinSelfWindow(item));
}
function pcCanDeleteEntry(item){
  if(typeof canAccess!=='function') return true;
  if(canAccess('petty-cash','delete')) return true;
  return !!(canAccess('petty-cash','self_5min') && pcWithinSelfWindow(item));
}

function pcEmpName(empId){var e=PC_EMPS.find(function(x){return x.empId===empId||x.id===empId;});return e?e.name:empId||'—';}
function pcEmpBal(empId){
  var funded=PC_IN.filter(function(i){return i.emp_id===empId;}).reduce(function(s,i){return s+(i.amount||0);},0);
  var spent=PC_EXP.filter(function(e){return e.emp_id===empId;}).reduce(function(s,e){return s+(e.amount||0);},0);
  return funded-spent;
}
function pcFmt(n){return '₹'+Number(n||0).toLocaleString('en-IN',{maximumFractionDigits:0});}

function pcRefresh(){
  var cont=document.getElementById('pc-main');if(!cont)return;
  // Who is allowed a blanket "see everyone" choice at all — the SAME
  // Employee Data Visibility control Access Control already exposes
  // (emp-data-scope: All/Department/Self). Self/Department-scoped
  // PC_EMPS/PC_IN/PC_EXP only ever hold what that viewer is allowed to
  // see to begin with (initPettyCash already scoped them), so offering a
  // literal "All Employees" choice to them was misleading even though it
  // could never actually surface anyone else's records.
  var pcScope=(typeof getEmpDataScope==='function')?getEmpDataScope():'all';

  // Filter data by selected employee
  var pcInF  = PC_EMP_FILTER==='all' ? PC_IN  : PC_IN.filter(function(i){return i.emp_id===PC_EMP_FILTER;});
  var pcExpF = PC_EMP_FILTER==='all' ? PC_EXP : PC_EXP.filter(function(e){return e.emp_id===PC_EMP_FILTER;});
  // Also apply the Today/This Week/etc. date-range filter — same field
  // logic as pcRenderList's own date filtering (date, falling back to
  // created_at). Without this, picking a period only changed the entry
  // list below while these three cards kept showing all-time totals,
  // which read as the cards "not updating" when a period was selected.
  var pcCardsRange=pcDateRangeFor(PC_DATE_FILTER);
  if(pcCardsRange){
    var inRange=function(i){ var ds=i.date||(i.created_at||'').slice(0,10); return ds>=pcCardsRange[0] && ds<=pcCardsRange[1]; };
    pcInF=pcInF.filter(inRange);
    pcExpF=pcExpF.filter(inRange);
  }
  if(pcSiteOn()){ pcInF=[]; pcExpF=pcExpForSite(pcExpF); }
  var totalIn=pcInF.reduce(function(s,i){return s+(parseFloat(i.amount)||0);},0);
  var totalOut=pcExpF.reduce(function(s,e){return s+(parseFloat(e.amount)||0);},0);
  var balance=totalIn-totalOut;
  var pcSiteMode=pcSiteOn();

  // Employee dropdown options — anyone with at least one transaction, PLUS
  // the logged-in viewer themselves even with zero transactions yet
  // (otherwise their own name never appears at all until their first
  // funding/expense entry, even though the filter already defaults to
  // them and the Fund/Record forms already default to them too).
  var pcMyId=pcMyEmpId();
  var pcPickable=PC_EMPS.filter(function(e){
    return (pcMyId && e.empId===pcMyId) ||
           PC_IN.some(function(i){return i.emp_id===e.empId||i.emp_id===e.id;})||
           PC_EXP.some(function(x){return x.emp_id===e.empId||x.emp_id===e.id;});
  });
  var allOptLabel=pcScope==='all'?'All Employees':'All (My Department)';
  var empOpts=(pcScope==='all'||pcPickable.length>1?'<option value="all">'+allOptLabel+'</option>':'')+
    pcPickable.map(function(e){
      return '<option value="'+e.empId+'"'+(PC_EMP_FILTER===e.empId?' selected':'')+'>'+e.name+'</option>';
    }).join('');
  // Nothing to pick between when a Self-scoped viewer can only ever see
  // their own single record — the whole filter bar is just noise then.
  var showEmpFilterBar = pcScope!=='self' && (pcScope==='all' || pcPickable.length>1);

  var html=
    // Employee filter dropdown — admins/"All"-scoped viewers only; see
    // pcScope above. Access Control's Employee Data Visibility setting
    // (per employee or per role) is what grants this.
    (!showEmpFilterBar ? '' :
    '<div style="background:var(--card-bg);border-radius:12px;padding:10px 14px;margin-bottom:12px;display:flex;align-items:center;gap:10px;">'+
      '<select onchange="pcSetEmpFilter(this.value)" style="flex:1;border:1.5px solid var(--navy);border-radius:8px;padding:7px 10px;font-size:13px;font-weight:700;font-family:Nunito,sans-serif;color:var(--navy);outline:none;cursor:pointer;">'+
        empOpts+
      '</select>'+
      (PC_EMP_FILTER!=='all'?'<button onclick="pcSetEmpFilter(\'all\')" style="font-size:11px;padding:5px 10px;border:1px solid var(--border);border-radius:6px;background:var(--bg);color:var(--text);cursor:pointer;font-weight:700;">&#10005; Clear</button>':'')+
    '</div>')+
    // grid-template-columns:repeat(3,1fr) alone isn't enough on narrow
    // phone widths: a grid item's default min-width is auto (its content's
    // min-content size), so a wide amount string like pcFmt() can force a
    // column past its 1fr share and push the row wider than the screen
    // instead of shrinking to fit. min-width:0 on each card lets it shrink,
    // and the amount/label get overflow:hidden + ellipsis as a backstop
    // plus smaller, screen-scaled font sizes so three cards reliably sit
    // in one row on a phone.
    '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:7px;margin-bottom:16px;">'+
      '<div class="card" style="text-align:center;background:linear-gradient(135deg,#1B5E20,#2E7D32);border:none;min-width:0;padding:10px 6px;">'+
        '<div style="font-size:clamp(9.5px,2.8vw,11.5px);font-weight:800;color:rgba(255,255,255,.85);text-transform:uppercase;letter-spacing:.3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Total Funded</div>'+
        '<div style="font-size:clamp(13px,4vw,18px);font-weight:900;color:white;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">'+(pcSiteMode?'—':pcFmt(totalIn))+'</div></div>'+
      '<div class="card" style="text-align:center;background:linear-gradient(135deg,#B71C1C,#C62828);border:none;min-width:0;padding:10px 6px;">'+
        '<div style="font-size:clamp(9.5px,2.8vw,11.5px);font-weight:800;color:rgba(255,255,255,.85);text-transform:uppercase;letter-spacing:.3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Total Spent</div>'+
        '<div style="font-size:clamp(13px,4vw,18px);font-weight:900;color:white;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">'+pcFmt(totalOut)+'</div></div>'+
      '<div class="card" style="text-align:center;background:linear-gradient(135deg,#1565C0,#1E88E5);border:none;min-width:0;padding:10px 6px;">'+
        '<div style="font-size:clamp(9.5px,2.8vw,11.5px);font-weight:800;color:rgba(255,255,255,.85);text-transform:uppercase;letter-spacing:.3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Balance</div>'+
        '<div style="font-size:clamp(13px,4vw,18px);font-weight:900;color:'+(balance>=0?'white':'#FFCDD2')+';margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">'+(pcSiteMode?'—':pcFmt(balance))+'</div></div>'+
    '</div>'+
    // Petty Cash has its own view/edit/delete permissions in Access
    // Control (same as every other module's canAccess checks), but this
    // screen never actually read them — view gated navigating here at
    // all, but funding, recording and deleting entries were all available
    // to anyone who could merely view the screen. Gate Fund/Record by
    // 'edit' here; delete is gated per-row further down.
    ((typeof canAccess!=='function' || canAccess('petty-cash','edit')) ?
    '<div style="display:flex;gap:8px;margin-bottom:12px;">'+
      '<button class="btn btn-green" onclick="pcOpenCashIn()">+ Fund Employee</button>'+
      '<button class="btn btn-red" onclick="pcOpenExpense()">− Record Expense</button>'+
    '</div>' : '')+
    '<div style="margin-bottom:12px;">'+
      '<button class="btn btn-outline" style="width:100%;" onclick="pcOpenReports()">📊 Download Report (Excel / PDF)</button>'+
    '</div>'+
    pcRenderTabs()+
    '<div id="pc-list"></div>';
  cont.innerHTML=html;
  pcRenderList();
  pcRenderSiteTabs();
  pcRenderDateFilter();
}

function pcRenderTabs(){
  return '<div id="pc-tab-bar" style="display:flex;gap:4px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;padding:4px;margin-bottom:10px;width:100%;box-sizing:border-box;">'+
    pcRenderTabButtons()+
  '</div>';
}

function pcSwitchTab(tab){
  PC_CAT=tab;
  // Re-render tab bar so active tab gets correct background
  var tabBar=document.getElementById('pc-tab-bar');
  if(tabBar) tabBar.innerHTML=pcRenderTabButtons();
  var list=document.getElementById('pc-list');
  if(list) pcRenderList();
}

function pcRenderTabButtons(){
  return ['all','cash-in','expenses','by-emp'].map(function(t){
    var active=PC_CAT===t;
    return '<button onclick="pcSwitchTab(\''+t+'\')" style="flex:1;min-width:0;white-space:nowrap;padding:7px 4px;border-radius:6px;border:none;font-family:Nunito;font-size:12px;font-weight:700;cursor:pointer;'+
      'background:'+(active?'var(--navy)':'transparent')+';color:'+(active?'white':'var(--text2)')+';transition:background .2s;">'+
      {all:'All','cash-in':'Cash In',expenses:'Expenses','by-emp':'By Employee'}[t]+'</button>';
  }).join('');
}

// Short name for a project given its full name, or for a comma-joined list
// of full names (expense rows store project names joined with ', ').
// Projects without a short name (older records) keep their full name.
function pcProjShort(txt){
  if(!txt) return txt;
  var out=String(txt);
  PC_PROJS.filter(function(p){return p.short_name && p.name;})
    .sort(function(a,b){return b.name.length-a.name.length;})
    .forEach(function(p){ out=out.split(p.name).join(p.short_name); });
  return out;
}

function pcRenderSiteTabs(){
  var wrap=document.getElementById('pc-site-tabs');if(!wrap)return;
  // "Office" alongside the real sites so expenses recorded against it
  // (see pcOpenExpense) can be filtered the same way any site can.
  var projects=['all','Office'].concat(PC_PROJS.map(function(p){return p.name;}));
  wrap.innerHTML=projects.map(function(p){
    // The filter key stays the full project name (that's what expense rows
    // store); only the visible label is the short name.
    return '<button onclick="pcFilterSite(\''+p+'\')" style="padding:6px 12px;border-radius:6px;border:1px solid var(--border);background:'+(PC_SITE_TAB===p?'var(--navy)':'var(--card-bg)')+';color:'+(PC_SITE_TAB===p?'white':'var(--text2)')+';font-family:Nunito;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;">'+pcProjShort(p)+'</button>';
  }).join('');
}

function pcFilterSite(proj){PC_SITE_TAB=proj;pcRenderSiteTabs();pcRefresh();}

// With a project (or Office) selected, Petty Cash shows ONLY that project's expenses: funding
// is not project-wise, so it is left out of the cards, the list and the reports. An expense split
// across several projects counts at that project's own share, not the whole amount.
function pcSiteOn(){ return PC_SITE_TAB!=='all'; }
function pcSiteShare(e){
  var want=String(PC_SITE_TAB||'').trim().toLowerCase();
  var allocs=[]; try{ allocs=e.project_allocations?(typeof e.project_allocations==='string'?JSON.parse(e.project_allocations):e.project_allocations):[]; }catch(x){ allocs=[]; }
  if(Array.isArray(allocs)&&allocs.length>1){
    var part=allocs.filter(function(a){return String(a.name||'').trim().toLowerCase()===want;})
                   .reduce(function(t,a){return t+(parseFloat(a.amount)||0);},0);
    return part;
  }
  return String(e.project||'').toLowerCase().indexOf(want)!==-1 ? (parseFloat(e.amount)||0) : 0;
}
function pcExpForSite(list){
  return list.map(function(e){
    var share=pcSiteShare(e);
    if(!(share>0)) return null;
    var c={}; for(var k in e) c[k]=e[k];
    c._fullAmount=e.amount; c.amount=share;
    return c;
  }).filter(Boolean);
}

// ── DATE RANGE FILTER ───────────────────────────────────────────────
// 'YYYY-MM-DD' in LOCAL time (not toISOString, which is UTC and can
// land on the wrong calendar day near midnight IST). Dates are compared
// as plain strings throughout — ISO 'YYYY-MM-DD' sorts lexicographically
// the same as chronologically, which sidesteps every timezone-parsing
// pitfall new Date('YYYY-MM-DD') has (it's parsed as UTC midnight).
function pcDateStr(d){
  return d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+('0'+d.getDate()).slice(-2);
}
function pcDateRangeFor(mode){
  var now=new Date();
  if(mode==='today'){ var s=pcDateStr(now); return [s,s]; }
  if(mode==='week'){
    // Monday as the start of the week.
    var day=now.getDay(), diff=(day===0?6:day-1);
    var start=new Date(now); start.setDate(now.getDate()-diff);
    return [pcDateStr(start), pcDateStr(now)];
  }
  if(mode==='month'){
    var start=new Date(now.getFullYear(), now.getMonth(), 1);
    return [pcDateStr(start), pcDateStr(now)];
  }
  if(mode==='year'){
    var start=new Date(now.getFullYear(), 0, 1);
    return [pcDateStr(start), pcDateStr(now)];
  }
  if(mode==='custom'){
    if(!PC_DATE_FROM||!PC_DATE_TO) return null;
    return PC_DATE_FROM<=PC_DATE_TO ? [PC_DATE_FROM,PC_DATE_TO] : [PC_DATE_TO,PC_DATE_FROM];
  }
  return null; // 'all' — no filtering
}
function pcRenderDateFilter(){
  var wrap=document.getElementById('pc-date-filter');if(!wrap)return;
  var modes=[['all','All'],['today','Today'],['week','This Week'],['month','This Month'],['year','This Year'],['custom','Custom']];
  var html=modes.map(function(m){
    var active=PC_DATE_FILTER===m[0];
    return '<button onclick="pcSetDateFilter(\''+m[0]+'\')" style="padding:6px 12px;border-radius:6px;border:1px solid var(--border);background:'+(active?'var(--navy)':'var(--card-bg)')+';color:'+(active?'white':'var(--text2)')+';font-family:Nunito;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;flex-shrink:0;">'+m[1]+'</button>';
  }).join('');
  if(PC_DATE_FILTER==='custom'){
    html+='<input type="date" id="pc-date-from" value="'+(PC_DATE_FROM||'')+'" style="font-size:11px;padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-family:Nunito,sans-serif;background:var(--card-bg);color:var(--text);flex-shrink:0;">'+
      '<span style="color:var(--text3);font-size:11px;flex-shrink:0;">to</span>'+
      '<input type="date" id="pc-date-to" value="'+(PC_DATE_TO||'')+'" style="font-size:11px;padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-family:Nunito,sans-serif;background:var(--card-bg);color:var(--text);flex-shrink:0;">'+
      '<button onclick="pcApplyCustomDate()" style="padding:6px 12px;border-radius:6px;border:none;background:var(--green);color:white;font-family:Nunito;font-size:11px;font-weight:800;cursor:pointer;flex-shrink:0;">Apply</button>';
  }
  wrap.innerHTML=html;
}
function pcSetDateFilter(mode){
  PC_DATE_FILTER=mode;
  if(mode==='custom' && !PC_DATE_FROM){
    var t=pcDateStr(new Date());
    PC_DATE_FROM=t; PC_DATE_TO=t;
  }
  // pcRefresh() re-renders the Total Funded/Total Spent/Balance cards
  // (which now apply this same date range — see pcRefresh) in addition
  // to the date-filter bar and the entry list it used to only call here;
  // without it the cards kept showing all-time totals while only the
  // list below reflected the period just picked.
  pcRefresh();
}
function pcApplyCustomDate(){
  var f=(document.getElementById('pc-date-from')||{}).value;
  var t=(document.getElementById('pc-date-to')||{}).value;
  if(!f||!t){toast('Pick both a from and to date','warning');return;}
  PC_DATE_FROM=f; PC_DATE_TO=t;
  pcRefresh();
}

function pcSetEmpFilter(empId){PC_EMP_FILTER=empId;pcRefresh();}

// ---------- Reports (Detail Statement / Day-wise Abstract) ----------
// Reuses the house accExportCSV/accExportPDF primitives (same ones every
// other module — Overheads, Loans, Salary Advances — uses) so these come
// out looking and behaving like every other export in the app. Reports
// respect whatever the user is currently looking at: the employee filter
// (PC_EMP_FILTER), the site/project tab (PC_SITE_TAB) and the date range
// (PC_DATE_FILTER), exactly like pcRenderList itself.

function pcCurrentFilterLabel(){
  var empLabel = PC_EMP_FILTER==='all' ? 'All Employees' : pcEmpName(PC_EMP_FILTER);
  var dateLabel = {all:'All Time',today:'Today',week:'This Week',month:'This Month',year:'This Year'}[PC_DATE_FILTER];
  if(!dateLabel) dateLabel = (PC_DATE_FILTER==='custom' && PC_DATE_FROM && PC_DATE_TO) ? (fmtDate(PC_DATE_FROM)+' to '+fmtDate(PC_DATE_TO)) : 'All Time';
  var siteLabel = PC_SITE_TAB!=='all' ? (' · '+pcProjShort(PC_SITE_TAB)) : '';
  return empLabel+' — '+dateLabel+siteLabel;
}

// Same filter logic as pcRenderList's All/Cash-In/Expenses branch, but
// always pulls both Cash-In and Expense entries together (a report needs
// both sides to show a running balance) and sorts oldest→newest so a
// running balance reads top-to-bottom the way a bank statement does.
function pcFilteredEntriesForReport(){
  var pcInSrc  = PC_EMP_FILTER==='all' ? PC_IN  : PC_IN.filter(function(i){return i.emp_id===PC_EMP_FILTER;});
  var pcExpSrc = PC_EMP_FILTER==='all' ? PC_EXP : PC_EXP.filter(function(e){return e.emp_id===PC_EMP_FILTER;});
  var list=[].concat(
    pcInSrc.map(function(i){var c={};for(var k in i)c[k]=i[k];c._type='in';return c;}),
    pcExpSrc.map(function(e){var c={};for(var k in e)c[k]=e[k];c._type='exp';return c;})
  );
  if(pcSiteOn()){
    // Project selected: only that project's expenses (funding is not project-wise)
    var _exp=pcExpForSite(list.filter(function(i){return i._type==='exp';})).map(function(e){e._type='exp';return e;});
    list=_exp;
  }
  var range=pcDateRangeFor(PC_DATE_FILTER);
  if(range) list=list.filter(function(i){
    var ds=i.date||(i.created_at||'').slice(0,10);
    return ds>=range[0] && ds<=range[1];
  });
  list.sort(function(a,b){
    var da=a.date||(a.created_at||'').slice(0,10);
    var db=b.date||(b.created_at||'').slice(0,10);
    if(da!==db) return da<db?-1:1;
    return new Date(a.created_at||0)-new Date(b.created_at||0);
  });
  return list;
}

function pcDetailStatementData(list){
  var header=['Date','Employee','Type','Project / Site','Category','Description','Funded','Spent','Balance'];
  var bal=0;
  var rows=list.map(function(item){
    var isIn=item._type==='in';
    var amt=parseFloat(item.amount)||0;
    bal += isIn?amt:-amt;
    return [
      fmtDate(item.date||(item.created_at||'').slice(0,10)),
      pcEmpName(item.emp_id),
      isIn?'Funded':'Spent',
      isIn?'All Projects':(pcProjShort(item.project)||'—'),
      isIn?(item.funded_by_type==='emp'?'Transfer':'Company'):(item.category||'—'),
      isIn?(item.purpose||'—'):(item.description||'—'),
      isIn?Math.round(amt):'',
      isIn?'':Math.round(amt),
      Math.round(bal)
    ];
  });
  var totFunded=0, totSpent=0;
  list.forEach(function(i){ var a=parseFloat(i.amount)||0; if(i._type==='in') totFunded+=a; else totSpent+=a; });
  // Balance is computed walking oldest→newest (above) so each row's
  // running balance is correct, but the report itself should read
  // latest-first — reverse the data rows for display and keep TOTAL
  // pinned at the very end (bottom of the table) either way.
  rows.reverse();
  rows.push(['TOTAL','','','','','',Math.round(totFunded),Math.round(totSpent),Math.round(bal)]);
  return {header:header, rows:rows};
}

function pcDayAbstractData(list){
  var byDay={}, order=[];
  list.forEach(function(item){
    var ds=item.date||(item.created_at||'').slice(0,10);
    if(!byDay[ds]){byDay[ds]={funded:0,spent:0}; order.push(ds);}
    var amt=parseFloat(item.amount)||0;
    if(item._type==='in') byDay[ds].funded+=amt; else byDay[ds].spent+=amt;
  });
  order.sort();
  var header=['Date','Funded','Spent','Net','Closing Balance'];
  var bal=0, totFunded=0, totSpent=0;
  var rows=order.map(function(ds){
    var d=byDay[ds], net=d.funded-d.spent;
    bal+=net; totFunded+=d.funded; totSpent+=d.spent;
    return [fmtDate(ds), Math.round(d.funded), Math.round(d.spent), Math.round(net), Math.round(bal)];
  });
  // Closing balance is walked oldest→newest (above), then the rows are
  // reversed so the report itself reads latest-day-first; TOTAL stays
  // pinned at the bottom.
  rows.reverse();
  rows.push(['TOTAL', Math.round(totFunded), Math.round(totSpent), Math.round(totFunded-totSpent), Math.round(bal)]);
  return {header:header, rows:rows};
}

function pcExportDetailExcel(){
  var list=pcFilteredEntriesForReport();
  if(!list.length){toast('No records for the current filters','warning');return;}
  var d=pcDetailStatementData(list);
  accExportCSV('Petty_Cash_Detail_Statement_'+new Date().toISOString().slice(0,10)+'.csv',
    [['Petty Cash — Detail Statement'],[pcCurrentFilterLabel()],['']].concat([d.header]).concat(d.rows));
}
function pcExportDetailPDF(){
  var list=pcFilteredEntriesForReport();
  if(!list.length){toast('No records for the current filters','warning');return;}
  var d=pcDetailStatementData(list);
  var rows=d.rows.map(function(r){
    return [r[0],r[1],r[2],r[3],r[4],r[5], r[6]===''?'':fmtINR(r[6]), r[7]===''?'':fmtINR(r[7]), fmtINR(r[8])];
  });
  ACC_RPT_LABEL=pcCurrentFilterLabel();
  accExportPDF('Petty Cash — Detail Statement', d.header, rows);
}
function pcExportAbstractExcel(){
  var list=pcFilteredEntriesForReport();
  if(!list.length){toast('No records for the current filters','warning');return;}
  var d=pcDayAbstractData(list);
  accExportCSV('Petty_Cash_Day_Abstract_'+new Date().toISOString().slice(0,10)+'.csv',
    [['Petty Cash — Day-wise Abstract'],[pcCurrentFilterLabel()],['']].concat([d.header]).concat(d.rows));
}
function pcExportAbstractPDF(){
  var list=pcFilteredEntriesForReport();
  if(!list.length){toast('No records for the current filters','warning');return;}
  var d=pcDayAbstractData(list);
  var rows=d.rows.map(function(r){ return [r[0], fmtINR(r[1]), fmtINR(r[2]), fmtINR(r[3]), fmtINR(r[4])]; });
  ACC_RPT_LABEL=pcCurrentFilterLabel();
  accExportPDF('Petty Cash — Day-wise Abstract', d.header, rows);
}

function pcOpenReports(){
  openSheet('ov-pc','sh-pc');
  document.getElementById('pc-sheet-body').innerHTML=
    '<div style="font-size:15px;font-weight:800;margin-bottom:6px;">Download Report</div>'+
    '<div style="font-size:11px;color:var(--text3);margin-bottom:14px;">Using current filters: <b>'+pcCurrentFilterLabel()+'</b></div>'+
    '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:10px;padding:14px;margin-bottom:12px;">'+
      '<div style="font-weight:800;font-size:13px;margin-bottom:4px;">Detail Statement</div>'+
      '<div style="font-size:11px;color:var(--text3);margin-bottom:10px;">Every funding and expense entry, in date order, with a running balance.</div>'+
      '<div style="display:flex;gap:8px;">'+
        '<button class="btn btn-green" style="flex:1;" onclick="pcExportDetailExcel()">⬇ Excel</button>'+
        '<button class="btn btn-navy" style="flex:1;" onclick="pcExportDetailPDF()">⬇ PDF</button>'+
      '</div>'+
    '</div>'+
    '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:10px;padding:14px;">'+
      '<div style="font-weight:800;font-size:13px;margin-bottom:4px;">Day-wise Abstract</div>'+
      '<div style="font-size:11px;color:var(--text3);margin-bottom:10px;">One row per day — funded, spent, net and closing balance.</div>'+
      '<div style="display:flex;gap:8px;">'+
        '<button class="btn btn-green" style="flex:1;" onclick="pcExportAbstractExcel()">⬇ Excel</button>'+
        '<button class="btn btn-navy" style="flex:1;" onclick="pcExportAbstractPDF()">⬇ PDF</button>'+
      '</div>'+
    '</div>';
  document.getElementById('pc-sheet-foot').innerHTML=
    '<button class="btn btn-outline" style="width:100%;" onclick="closeSheet(\'ov-pc\',\'sh-pc\')">Close</button>';
}

function pcRenderList(){
  var cont=document.getElementById('pc-list');if(!cont)return;
  var tab=PC_CAT;
  if(tab==='by-emp'){
    var allEmpIds;
    if(PC_EMP_FILTER!=='all'){
      allEmpIds=[PC_EMP_FILTER];
    } else {
      allEmpIds=[...new Set([
        ...PC_IN.map(function(i){return i.emp_id;}).filter(Boolean),
        ...PC_EXP.map(function(e){return e.emp_id;}).filter(Boolean)
      ])];
      PC_EMPS.forEach(function(e){if(e.empId&&!allEmpIds.includes(e.empId))allEmpIds.push(e.empId);});
    }

    cont.innerHTML=allEmpIds.map(function(empId){
      var funded=PC_IN.filter(function(i){return i.emp_id===empId;}).reduce(function(s,i){return s+(parseFloat(i.amount)||0);},0);
      var spentRows=PC_EXP.filter(function(e){return e.emp_id===empId;});
      if(pcSiteOn()) spentRows=pcExpForSite(spentRows);
      var spent=spentRows.reduce(function(s,e){return s+(parseFloat(e.amount)||0);},0);
      if(pcSiteOn()){
        if(spent===0) return '';   // nothing spent on this project by this employee
        return '<div class="card" style="margin-bottom:8px;">'+
          '<div style="display:flex;justify-content:space-between;align-items:center;">'+
            '<div style="font-weight:800;font-size:13px;">'+pcEmpName(empId)+'</div>'+
            '<div style="font-weight:900;color:#C62828;font-size:16px;">'+pcFmt(spent)+'</div></div>'+
          '<div style="font-size:11px;color:var(--text3);margin-top:5px;"><span style="color:#C62828;font-weight:700;">&#8595; Spent on '+PC_SITE_TAB+': '+pcFmt(spent)+'</span></div>'+
        '</div>';
      }
      var bal=funded-spent;
      if(funded===0&&spent===0) return ''; // skip employees with no transactions
      return '<div class="card" style="margin-bottom:8px;">'+
        '<div style="display:flex;justify-content:space-between;align-items:center;">'+
          '<div style="font-weight:800;font-size:13px;">'+pcEmpName(empId)+'</div>'+
          '<div style="font-weight:900;color:'+(bal>=0?'var(--green)':'var(--red)')+';font-size:16px;">'+pcFmt(bal)+'</div>'+
        '</div>'+
        '<div style="display:flex;gap:16px;font-size:11px;color:var(--text3);margin-top:5px;">'+
          '<span style="color:#2E7D32;font-weight:700;">&#8593; Funded: '+pcFmt(funded)+'</span>'+
          '<span style="color:#C62828;font-weight:700;">&#8595; Spent: '+pcFmt(spent)+'</span>'+
          '<span style="color:'+(bal>=0?'#1565C0':'#C62828')+';font-weight:800;">Balance: '+pcFmt(bal)+'</span>'+
        '</div>'+
      '</div>';
    }).filter(Boolean).join('')||'<div style="text-align:center;padding:30px;color:var(--text3);">No transactions yet</div>';
    return;
  }
  var pcInSrc  = PC_EMP_FILTER==='all'?PC_IN :PC_IN.filter(function(i){return i.emp_id===PC_EMP_FILTER;});
  var pcExpSrc = PC_EMP_FILTER==='all'?PC_EXP:PC_EXP.filter(function(e){return e.emp_id===PC_EMP_FILTER;});
  if(pcSiteOn()){
    if(tab==='cash-in'){ cont.innerHTML='<div style="text-align:center;padding:30px;color:var(--text3);">Cash in is not tracked project-wise.<br>Select <b>All</b> to see funding.</div>'; return; }
    pcInSrc=[]; pcExpSrc=pcExpForSite(pcExpSrc);
  }
  var list=tab==='cash-in'?pcInSrc:tab==='expenses'?pcExpSrc:[...pcInSrc.map(function(i){return Object.assign({},i,{_type:'in'});}),...pcExpSrc.map(function(e){return Object.assign({},e,{_type:'exp'});})];
  // Newest entry DATE first (not newest keyed-in first), so a back-dated
  // entry lands where its date belongs. Same-day entries then fall back to
  // when they were recorded, latest first.
  var pcDs=function(i){ return i.date||(i.created_at||'').slice(0,10); };
  list=list.sort(function(a,b){
    var da=pcDs(a), db=pcDs(b);
    if(da!==db) return da<db?1:-1;
    return new Date(b.created_at||0)-new Date(a.created_at||0);
  });
  if(false)list=list.filter(function(i){
    // (superseded: with a site selected, funding is dropped above and expenses are scoped by pcExpForSite)
    // Cash In (funding) entries are deliberately not tied to one project —
    // "money handed to an employee can be spent across any site" (see
    // pcSaveCashIn) — so they're always saved with project:'All Projects'.
    // That never matches a specific Site tab, so a funding entry would
    // silently vanish from the All/Cash In tabs whenever any site other
    // than "All" was selected, even though By Employee (which never
    // applied this filter) still showed it — exactly what was reported.
    // Only expenses are actually scoped to a real project, so only filter
    // those by site; always keep funding entries regardless of site tab.
    if(i._type==='in'||tab==='cash-in') return true;
    return (i.project||'').toLowerCase().includes(PC_SITE_TAB.toLowerCase());
  });
  var pcDateRange=pcDateRangeFor(PC_DATE_FILTER);
  if(pcDateRange)list=list.filter(function(i){
    var ds=i.date||(i.created_at||'').slice(0,10);
    return ds>=pcDateRange[0] && ds<=pcDateRange[1];
  });
  if(!list.length){cont.innerHTML='<div style="text-align:center;padding:30px;color:var(--text3);">No records'+(pcDateRange?' for this period':'')+'.</div>';return;}
  // Balance of that employee's petty cash right after each entry (all entries, oldest first)
  var pcBalAfter={};
  (function(){
    var ds=function(i){ return i.date||(i.created_at||'').slice(0,10); };
    var all=[].concat(PC_IN.map(function(i){return {r:i,s:1};}),PC_EXP.map(function(e){return {r:e,s:-1};}));
    all.sort(function(a,b){ var x=ds(a.r), y=ds(b.r); if(x!==y) return x<y?-1:1; return new Date(a.r.created_at||0)-new Date(b.r.created_at||0); });
    var run={};
    all.forEach(function(o){ var k=o.r.emp_id||''; run[k]=(run[k]||0)+o.s*(parseFloat(o.r.amount)||0); pcBalAfter[(o.s>0?'in':'exp')+o.r.id]=run[k]; });
  })();
  var pcTotalN=list.length;
  cont.innerHTML='<div style="font-size:11.5px;font-weight:800;color:var(--text2);margin:0 2px 8px;">&#128196; '+pcTotalN+' recorded entr'+(pcTotalN===1?'y':'ies')+(pcDateRange?' in this period':'')+(pcTotalN>PC_LIMIT?' \u00b7 showing latest '+PC_LIMIT:' \u00b7 showing all')+'</div>'+list.slice(0,PC_LIMIT).map(function(item){
    var isIn=item._type==='in'||tab==='cash-in';
    var col=isIn?'#2E7D32':'#C62828';
    // The title line shows the category (expenses always have one) or a
    // generic "Cash In" label (funding entries have no category). Either
    // way that's just a bucket, not what the money was actually for — so
    // the purpose/description text (required "what was purchased" on
    // expenses, optional free text on funding) needs its own visible
    // line, not just a fallback inside the title that only ever showed
    // when category was missing.
    var purposeText = isIn ? item.purpose : item.description;
    var escPc=function(s){return (s||'').replace(/</g,'&lt;').replace(/>/g,'&gt;');};
    return '<div style="background:var(--card-bg);border-radius:12px;border:1px solid var(--border);padding:12px 14px;margin-bottom:8px;display:flex;align-items:center;justify-content:space-between;box-shadow:var(--shadow);">'+
      '<div style="display:flex;align-items:center;gap:10px;">'+
        '<div style="width:36px;height:36px;border-radius:10px;background:'+col+'20;display:flex;align-items:center;justify-content:center;font-size:16px;flex-shrink:0;">'+(isIn?'💰':'🧾')+'</div>'+
        '<div>'+
          '<div style="font-size:13px;font-weight:800;color:var(--text);">'+(item.category||(isIn?'Cash In':'Expense'))+'</div>'+
          (purposeText?'<div style="font-size:12px;color:var(--text2);font-weight:600;margin-top:1px;">'+escPc(purposeText)+'</div>':'')+
          '<div style="font-size:11px;color:var(--text3);margin-top:1px;">'+(item.date?'<b style="color:var(--text);font-size:12px;font-weight:900;">'+fmtDate(item.date)+'</b> · ':'')+(pcEmpName(item.emp_id))+((!isIn&&item.project)?' · '+pcProjShort(item.project):'')+'</div>'+
          (isIn&&item.funded_by?'<div style="font-size:11px;color:#1565C0;font-weight:700;">'+(item.funded_by_type==='transfer_out'?'&#8594; to '+pcEmpName(item.funded_by_emp):'&#8592; from '+item.funded_by)+'</div>':'')+
          (!isIn&&item.linked_id?'<div style="font-size:11px;color:#2E7D32;font-weight:800;margin-top:3px;">&#128279; Paid to party \u2014 attached to a '+(item.linked_kind==='work_advance'?'party advance':'bill payment')+'</div>':'')+
          (!isIn&&item.payout_status&&item.payout_status!=='not_applicable'?(function(){
            var b=PC_PAYOUT_BADGE[item.payout_status]||PC_PAYOUT_BADGE.pending;
            var clickable=item.payout_status==='pending'||item.payout_status==='failed';
            return '<div style="margin-top:4px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">'+
              '<span '+(clickable?'onclick="pcAddUtr(\''+item.id+'\')"':'')+' style="font-size:11px;font-weight:800;background:'+b[0]+';color:'+b[1]+';padding:2px 8px;border-radius:10px;'+(clickable?'cursor:pointer;':'')+'">'+b[2]+'</span>'+
              (item.payout_utr?'<span style="font-size:11px;color:var(--text3);font-weight:700;">UTR '+item.payout_utr+'</span>':'')+
            '</div>';
          })():'')+
        '</div>'+
      '</div>'+
      '<div style="text-align:right;">'+
        '<div style="font-size:15px;font-weight:900;color:'+col+';">'+(isIn?'+':'-')+pcFmt(item.amount)+'</div>'+
        (pcBalAfter[(isIn?'in':'exp')+item.id]!==undefined?'<div style="font-size:10.5px;font-weight:700;color:'+(pcBalAfter[(isIn?'in':'exp')+item.id]<0?'#C62828':'var(--text3)')+';">Balance: '+pcFmt(pcBalAfter[(isIn?'in':'exp')+item.id])+'</div>':'')+
        '<div style="display:flex;gap:6px;justify-content:flex-end;margin-top:4px;">'+
        (pcCanEditEntry(item) ?
        // Small round icon-only button (visible chip background so it's
        // still tappable/findable, same fix as before for the ✎ glyph
        // not rendering in every font) — just the icon now, no "Edit"
        // text label, since the full chip read as too large/heavy in
        // the list.
        '<button onclick="pcOpenEditEntry(\''+item.id+'\',\''+(isIn?'in':'exp')+'\')" style="background:#E3F2FD;border:none;color:#1565C0;cursor:pointer;font-size:13px;font-weight:900;border-radius:50%;width:24px;height:24px;line-height:1;padding:0;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;" title="Edit">&#9998;</button>' : '')+
        (pcCanDeleteEntry(item) ?
        '<button onclick="pcDeleteEntry(\''+item.id+'\',\''+(isIn?'in':'exp')+'\')" style="background:#FFEBEE;border:none;color:#C62828;cursor:pointer;font-size:15px;font-weight:900;border-radius:50%;width:24px;height:24px;line-height:1;padding:0;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;" title="Delete">&#215;</button>' : '')+
        '</div>'+
      '</div>'+
    '</div>';
  }).join('')+(pcTotalN>PC_LIMIT?'<div id="pc-more-sentinel" style="text-align:center;padding:14px;font-size:12px;color:var(--text3);font-weight:700;">&#9203; Loading more\u2026 <button class="btn btn-outline" style="margin-left:8px;" onclick="pcShowMore(50)">Load 50 more</button></div>':'');
  // Infinite scroll: when the bottom marker comes into view, load the next 50
  if(window._pcObs){ try{window._pcObs.disconnect();}catch(e){} window._pcObs=null; }
  var sent=document.getElementById('pc-more-sentinel');
  if(sent && 'IntersectionObserver' in window){
    window._pcObs=new IntersectionObserver(function(es){ if(es[0].isIntersecting){ window._pcObs.disconnect(); window._pcObs=null; pcShowMore(50); } },{rootMargin:'300px'});
    window._pcObs.observe(sent);
  }
}

function pcToggleSrcEmp(){
  var v=(document.getElementById('pci-src')||{}).value;
  var w=document.getElementById('pci-src-emp-wrap');
  if(w) w.style.display=(v==='emp')?'':'none';
}

function pcOpenCashIn(){
  openSheet('ov-pc','sh-pc');
  document.getElementById('pc-sheet-body').innerHTML=
    '<div style="font-size:15px;font-weight:800;margin-bottom:14px;">Fund Employee</div>'+
    '<label class="flbl">Employee *</label><select class="fsel" id="pci-emp"><option value="">Select employee...</option>'+
      PC_EMPS.map(function(e){return '<option value="'+e.empId+'"'+(e.empId===pcMyEmpId()?' selected':'')+'>'+e.name+(e.dept?' ('+e.dept+')':'')+'</option>';}).join('')+'</select>'+
    '<label class="flbl">Amount (₹) *</label><input class="finp" id="pci-amount" type="number" placeholder="0">'+
    '<label class="flbl">Funded By *</label><select class="fsel" id="pci-src" onchange="pcToggleSrcEmp()">'+
      '<option value="bank">Company — Bank</option>'+
      '<option value="cash">Company — Cash in Hand</option>'+
      '<option value="emp">Another Employee (transfer)</option>'+
    '</select>'+
    '<div id="pci-src-emp-wrap" style="display:none;">'+
      '<label class="flbl">Transferred From *</label><select class="fsel" id="pci-src-emp"><option value="">Select employee...</option>'+
        PC_EMPS.map(function(e){return '<option value="'+e.empId+'">'+e.name+(e.dept?' ('+e.dept+')':'')+'</option>';}).join('')+'</select>'+
      '<div style="font-size:11px;color:var(--text3);margin:-6px 0 8px;">The sender\'s petty cash balance will be reduced by the same amount.</div>'+
    '</div>'+
    '<label class="flbl">Date</label><input class="finp" id="pci-date" type="date" value="'+new Date().toISOString().slice(0,10)+'">'+
    '<label class="flbl">Purpose</label><input class="finp" id="pci-purpose" placeholder="Purpose of funding">'+
    '<label class="flbl">Remarks</label><input class="finp" id="pci-remarks" placeholder="Remarks">';
  document.getElementById('pc-sheet-foot').innerHTML=
    '<button class="btn btn-outline" onclick="closeSheet(\'ov-pc\',\'sh-pc\')">Cancel</button>'+
    '<button class="btn btn-green" onclick="pcSaveCashIn()">💰 Fund</button>';
}

// Double-submit guard for the Fund / Record Expense sheet. Both saves do
// several awaited network calls (insert, optional transfer-out insert,
// reload, GL auto-post, UPI payout), during which the Save button stayed
// live — a second tap inserted a duplicate funding/expense row (and, for
// UPI, could even trigger a second payout). While saving, this shows a
// spinner on the primary button, disables every control in the sheet,
// and blocks taps on the sheet/overlay (so it can't be dismissed
// half-way either). pcLockSheet(false) restores everything — used on
// failure so the person can fix the problem and retry. PC_SAVING itself
// also makes a re-entrant call return immediately, covering a
// double-tap that lands before the disabled state is painted.
var PC_SAVING=false;
function pcLockSheet(on, busyLabel){
  PC_SAVING=!!on;
  var sheet=document.getElementById('sh-pc'), ov=document.getElementById('ov-pc'), foot=document.getElementById('pc-sheet-foot');
  var footBtns=foot?foot.querySelectorAll('button'):[];
  var primary=footBtns.length?footBtns[footBtns.length-1]:null;
  if(on){
    if(primary && primary.getAttribute('data-orig-html')===null){
      primary.setAttribute('data-orig-html', primary.innerHTML);
      primary.innerHTML='<span class="btn-spinner"></span>'+(busyLabel||'Saving...');
    }
    if(sheet){
      sheet.querySelectorAll('button,input,select,textarea').forEach(function(el){ el.disabled=true; });
      sheet.style.pointerEvents='none';
    }
    footBtns.forEach(function(b){ b.style.opacity='.65'; b.style.cursor='wait'; });
    if(ov) ov.style.pointerEvents='none';
  } else {
    if(sheet){
      sheet.querySelectorAll('button,input,select,textarea').forEach(function(el){ el.disabled=false; });
      sheet.style.pointerEvents='';
    }
    footBtns.forEach(function(b){ b.style.opacity=''; b.style.cursor=''; });
    if(primary && primary.getAttribute('data-orig-html')!==null){
      primary.innerHTML=primary.getAttribute('data-orig-html');
      primary.removeAttribute('data-orig-html');
    }
    if(ov) ov.style.pointerEvents='';
  }
}

async function pcSaveCashIn(){
  if(PC_SAVING) return;
  if(typeof canAccess==='function' && !canAccess('petty-cash','edit')){toast('You do not have permission to fund employees','error');return;}
  var emp=gv('pci-emp'), amount=parseFloat(gv('pci-amount'));
  if(!emp){toast('Select employee','warning');return;}
  if(!amount||amount<=0){toast('Enter valid amount','warning');return;}
  var src=gv('pci-src')||'bank';
  var srcEmp=gv('pci-src-emp');
  if(src==='emp'){
    if(!srcEmp){toast('Select the employee transferring the funds','warning');return;}
    if(srcEmp===emp){toast('Cannot transfer to the same employee','warning');return;}
  }
  var nameOf=function(id){ return (PC_EMPS.find(function(x){return x.empId===id;})||{}).name||id; };
  var empName=nameOf(emp);
  var srcLabel = src==='bank' ? 'Company — Bank' : src==='cash' ? 'Company — Cash in Hand' : nameOf(srcEmp);
  pcLockSheet(true,'Funding...');
  try{
    var when=gv('pci-date')||new Date().toISOString().slice(0,10);
    // No project on funding: money handed to an employee can be spent across
    // any site. Project allocation happens on the expense entry, which already
    // supports splitting one expense across multiple projects.
    var res=await sbInsert('petty_cash_in',{emp_id:emp,amount:amount,date:when,
      project:'All Projects',purpose:gv('pci-purpose'),remarks:gv('pci-remarks'),
      funded_by:srcLabel, funded_by_type:src, funded_by_emp:(src==='emp'?srcEmp:null)});

    // Employee-to-employee transfer: the company's total petty cash is
    // unchanged, so the sender must be debited by the same amount —
    // otherwise the money would appear twice across the two balances.
    if(src==='emp'){
      await sbInsert('petty_cash_in',{emp_id:srcEmp,amount:-amount,date:when,
        project:'All Projects',
        purpose:'Transfer to '+empName+(gv('pci-purpose')?' — '+gv('pci-purpose'):''),
        remarks:gv('pci-remarks'), funded_by:'Transfer out', funded_by_type:'transfer_out', funded_by_emp:emp});
    }

    closeSheet('ov-pc','sh-pc');await initPettyCash();
    toast(src==='emp'?('Transferred '+pcFmt(amount)+' from '+srcLabel+' to '+empName):('Employee funded: '+pcFmt(amount)),'success');

    // GL: Dr Petty Cash in Hand / Cr Bank or Cash. An employee-to-employee
    // transfer moves cash within Petty Cash in Hand, so there is nothing to
    // post at company level — the ledger balance is unchanged.
    if(src!=='emp' && res&&res[0]&&typeof accAutoPost==='function'){
      accAutoPost({type:'Contra', date:when, partyName:empName,
        debitCode:'1101', creditCode:(src==='cash'?'1001':'1002'), amount:amount,
        narration:'Petty cash funded to '+empName+' from '+srcLabel+(gv('pci-purpose')?' — '+gv('pci-purpose'):''),
        sourceType:'petty_cash_in', sourceId:res[0].id});
    }
  }catch(e){toast('Error: '+e.message,'error');}
  finally{ pcLockSheet(false); }
}

function pcOpenExpense(){
  openSheet('ov-pc','sh-pc');
  // "Office" is a standing synthetic entry, not a row from the projects
  // table — for expenses that aren't tied to any construction site (rent,
  // stationery, office supplies, etc). Marked data-office so it's
  // excluded from the "All Projects" one-click selector (that means every
  // real site, not the office) and from the Site filter tab's project
  // list, while still behaving like any other checkbox for allocation
  // and saving purposes (pcComputeAllocations doesn't distinguish it).
  var officeCheck='<label style="display:flex;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid var(--border);font-size:12.5px;font-weight:800;color:var(--text);cursor:pointer;">'+
      '<input type="checkbox" class="pce-proj-chk" value="office" data-name="Office" data-contract="0" data-office="1" style="width:16px;height:16px;" onchange="pcUpdateAllocPreview()">'+
      '&#127970; Office'+
    '</label>';
  var realProjChecks=entryProjects(PC_PROJS).map(function(p){
    return '<label style="display:flex;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid var(--border);font-size:12.5px;font-weight:600;cursor:pointer;">'+
      '<input type="checkbox" class="pce-proj-chk" value="'+p.id+'" data-name="'+(p.name||'').replace(/"/g,'&quot;')+'" data-contract="'+(parseFloat(p.contract_value)||0)+'" style="width:16px;height:16px;" onchange="pcUpdateAllocPreview()">'+
      (p.short_name||p.name||'Unnamed')+
    '</label>';
  }).join('')||'<div style="font-size:11px;color:var(--text3);padding:6px 0;">No projects found</div>';
  var projChecks=officeCheck+realProjChecks;
  document.getElementById('pc-sheet-body').innerHTML=
    '<div style="font-size:15px;font-weight:800;margin-bottom:14px;">Record Expense</div>'+
    '<label class="flbl">Employee *</label><select class="fsel" id="pce-emp"><option value="">Select employee...</option>'+
      PC_EMPS.map(function(e){return '<option value="'+e.empId+'"'+(e.empId===pcMyEmpId()?' selected':'')+'>'+e.name+'</option>';}).join('')+'</select>'+
    '<label class="flbl">Category *</label><select class="fsel" id="pce-cat"><option value="">Select...</option>'+
      pcCats().map(function(c){return '<option value="'+c+'">'+c+'</option>';}).join('')+'<option disabled>──────────</option><option value="__cat_edit__" data-type="pettycash">&#9998; Add / Edit list…</option></select>'+
    '<label class="flbl">Amount (₹) *</label><input class="finp" id="pce-amount" type="number" placeholder="0" oninput="pcUpdateAllocPreview()">'+
    '<label class="flbl">Date</label><input class="finp" id="pce-date" type="date" value="'+new Date().toISOString().slice(0,10)+'">'+
    '<label class="flbl">Payment Method</label>'+
    '<div style="display:flex;gap:8px;margin-bottom:10px;">'+
      '<label style="flex:1;display:flex;align-items:center;gap:6px;background:var(--bg);color:var(--text);border:1.5px solid var(--border);border-radius:8px;padding:8px 10px;font-size:11.5px;font-weight:700;cursor:pointer;">'+
        '<input type="radio" name="pce-paymethod" value="cash" checked onchange="pcTogglePayMethod()">Cash</label>'+
      '<label style="flex:1;display:flex;align-items:center;gap:6px;background:var(--bg);color:var(--text);border:1.5px solid var(--border);border-radius:8px;padding:8px 10px;font-size:11.5px;font-weight:700;cursor:pointer;">'+
        '<input type="radio" name="pce-paymethod" value="upi" onchange="pcTogglePayMethod()">UPI</label>'+
    '</div>'+
    '<div id="pce-upi-wrap" style="display:none;margin-bottom:10px;">'+
      '<label class="flbl">Pay To</label>'+
      '<button type="button" onclick="pcOpenQRScanner()" style="width:100%;background:var(--navy);color:white;border:none;border-radius:8px;padding:10px;font-size:12px;font-weight:800;cursor:pointer;margin-bottom:8px;">&#128247; Scan UPI QR Code</button>'+
      '<div id="pce-upi-scanned" style="display:none;background:#E8F5E9;border:1px solid #A5D6A7;border-radius:8px;padding:8px 10px;margin-bottom:8px;font-size:11.5px;color:#2E7D32;font-weight:700;"></div>'+
      '<div style="font-size:10.5px;color:var(--text3);margin:2px 0 4px;">or type UPI ID / mobile number directly</div>'+
      '<input class="finp" id="pce-upi-id" placeholder="vendor@upi or 9876543210" oninput="pcClearScannedUPI()">'+
      '<input class="finp" id="pce-upi-name" placeholder="Payee name (optional)" style="margin-top:8px;">'+
    '</div>'+
    '<label class="flbl">Project(s) *</label>'+
    '<div style="font-size:10.5px;color:var(--text3);margin-bottom:4px;">Select one or more projects this expense should be recorded against.</div>'+
    '<label style="display:flex;align-items:center;gap:8px;padding:8px 10px;border:1.5px solid #1565C0;border-radius:8px;background:#E3F2FD;font-size:12.5px;font-weight:800;color:#1565C0;cursor:pointer;margin-bottom:6px;">'+
      '<input type="checkbox" id="pce-proj-all" style="width:16px;height:16px;" onchange="pcToggleAllProjects(this.checked)">All Projects (select every site in one click)'+
    '</label>'+
    '<div style="max-height:180px;overflow-y:auto;border:1px solid var(--border);border-radius:8px;padding:6px 10px;margin-bottom:10px;">'+projChecks+'</div>'+
    '<div id="pce-dist-wrap" style="display:none;margin-bottom:10px;">'+
      '<label class="flbl">Distribute Expense Across Projects</label>'+
      '<div style="display:flex;gap:8px;margin-bottom:8px;">'+
        '<label style="flex:1;display:flex;align-items:center;gap:6px;background:var(--bg);color:var(--text);border:1.5px solid var(--border);border-radius:8px;padding:8px 10px;font-size:11.5px;font-weight:700;cursor:pointer;">'+
          '<input type="radio" name="pce-dist" value="equal" checked onchange="pcUpdateAllocPreview()">Equal Split</label>'+
        '<label style="flex:1;display:flex;align-items:center;gap:6px;background:var(--bg);color:var(--text);border:1.5px solid var(--border);border-radius:8px;padding:8px 10px;font-size:11.5px;font-weight:700;cursor:pointer;">'+
          '<input type="radio" name="pce-dist" value="contract" onchange="pcUpdateAllocPreview()">By Contract Value Ratio</label>'+
      '</div>'+
      '<div id="pce-alloc-preview" style="background:var(--bg);color:var(--text);border-radius:8px;padding:8px 10px;font-size:11px;"></div>'+
    '</div>'+
    '<label class="flbl">Description *</label><input class="finp" id="pce-desc" placeholder="What was purchased?">'+
    '<label class="flbl">Bill/Receipt No</label><input class="finp" id="pce-bill" placeholder="Receipt number">'+
    '<label class="flbl">Remarks</label><input class="finp" id="pce-remarks" placeholder="Remarks">';
  document.getElementById('pc-sheet-foot').innerHTML=
    '<button class="btn btn-outline" onclick="closeSheet(\'ov-pc\',\'sh-pc\')">Cancel</button>'+
    '<button class="btn btn-red" onclick="pcSaveExpense()">🧾 Save</button>';
}

// Compute the per-project split for the currently checked projects + amount,
// using the selected distribution method. Returns [{id,name,amount}, ...].
function pcComputeAllocations(){
  var amount=parseFloat((document.getElementById('pce-amount')||{value:0}).value)||0;
  var method=(document.querySelector('input[name="pce-dist"]:checked')||{value:'equal'}).value;
  var chosen=Array.prototype.slice.call(document.querySelectorAll('.pce-proj-chk:checked')).map(function(chk){
    return {id:chk.value,name:chk.getAttribute('data-name'),contract:parseFloat(chk.getAttribute('data-contract'))||0};
  });
  if(!chosen.length) return [];
  if(chosen.length===1) return [{id:chosen[0].id,name:chosen[0].name,amount:amount}];
  if(method==='contract'){
    var totalContract=chosen.reduce(function(s,p){return s+p.contract;},0);
    if(totalContract>0){
      return chosen.map(function(p){return {id:p.id,name:p.name,amount:Math.round(amount*(p.contract/totalContract)*100)/100};});
    }
    // No contract values available — fall back to equal split
  }
  var share=Math.round((amount/chosen.length)*100)/100;
  return chosen.map(function(p){return {id:p.id,name:p.name,amount:share};});
}

// Checks/unchecks every individual project box in one click — "on top of
// the project list" per the request, so recording an expense that really
// does span the whole company doesn't mean tapping each site one by one.
function pcToggleAllProjects(checked){
  // :not([data-office]) — "All Projects" means every real site, not the
  // synthetic Office entry, which stays exactly as the user left it.
  document.querySelectorAll('.pce-proj-chk:not([data-office])').forEach(function(chk){ chk.checked=checked; });
  pcUpdateAllocPreview();
}
// Keeps the "All Projects" box honest when someone ticks/unticks sites one
// at a time instead — checked only once every individual real-project box
// is checked (Office doesn't count either way), not a stale leftover from
// the last time "All Projects" was clicked.
function pcSyncAllProjectsBox(){
  var all=document.querySelectorAll('.pce-proj-chk:not([data-office])');
  var allBox=document.getElementById('pce-proj-all');
  if(allBox) allBox.checked = all.length>0 && document.querySelectorAll('.pce-proj-chk:not([data-office]):checked').length===all.length;
}
function pcUpdateAllocPreview(){
  pcSyncAllProjectsBox();
  var chosenCount=document.querySelectorAll('.pce-proj-chk:checked').length;
  var wrap=document.getElementById('pce-dist-wrap');
  if(!wrap) return;
  wrap.style.display=chosenCount>1?'block':'none';
  if(chosenCount<=1) return;
  var pcFmtLocal=function(n){return '₹'+Number(n||0).toLocaleString('en-IN',{maximumFractionDigits:0});};
  var allocs=pcComputeAllocations();
  var prev=document.getElementById('pce-alloc-preview');
  if(prev) prev.innerHTML=allocs.map(function(a){
    return '<div style="display:flex;justify-content:space-between;padding:2px 0;"><span>'+pcProjShort(a.name)+'</span><span style="font-weight:800;color:#4A148C;">'+pcFmtLocal(a.amount)+'</span></div>';
  }).join('');
}

async function pcSaveExpense(){
  if(PC_SAVING) return;
  if(typeof canAccess==='function' && !canAccess('petty-cash','edit')){toast('You do not have permission to record expenses','error');return;}
  var emp=gv('pce-emp'), cat=gv('pce-cat'), amount=parseFloat(gv('pce-amount')), desc=gv('pce-desc');
  if(!emp){toast('Select employee','warning');return;}
  if(!cat){toast('Select category','warning');return;}
  if(!amount||amount<=0){toast('Enter valid amount','warning');return;}
  if(!desc){toast('Description required','warning');return;}
  var allocations=pcComputeAllocations();
  if(!allocations.length){toast('Select at least one project','warning');return;}
  var method=(document.querySelector('input[name="pce-dist"]:checked')||{value:'equal'}).value;
  var bal=pcEmpBal(emp);
  if(amount>bal){toast('Insufficient balance. Available: '+pcFmt(bal),'warning');}

  var payMethod=(document.querySelector('input[name="pce-paymethod"]:checked')||{value:'cash'}).value;
  var upiId = payMethod==='upi' ? gv('pce-upi-id') : '';
  if(payMethod==='upi' && !upiId){ toast('Scan a QR code or enter a UPI ID / mobile number','warning'); return; }

  pcLockSheet(true,'Saving...');
  try{
    var res=await sbInsert('petty_cash_expenses',{
      emp_id:emp,category:cat,amount:amount,date:gv('pce-date'),
      project:allocations.map(function(p){return p.name;}).join(', '),
      project_ids:JSON.stringify(allocations.map(function(p){return p.id;})),
      project_allocations:JSON.stringify(allocations),
      distribution_method:allocations.length>1?method:null,
      description:desc,bill_no:gv('pce-bill'),remarks:gv('pce-remarks'),
      payout_status: payMethod==='upi' ? 'pending' : 'not_applicable',
      payee_upi_id: upiId||null,
      payee_name: payMethod==='upi' ? (gv('pce-upi-name')||null) : null
    });
    closeSheet('ov-pc','sh-pc');await initPettyCash();
    if(payMethod==='upi'){
      toast('Expense recorded — initiating UPI payout...','info');
      if(res&&res[0]&&typeof pcInitiateUpiPayout==='function') await pcInitiateUpiPayout(res[0].id);
    } else {
      toast('Expense recorded: '+pcFmt(amount),'success');
    }

    // Auto-post to Accounts: Dr [Category Expense], Cr Petty Cash in Hand
    if(res&&res[0]&&typeof accAutoPost==='function'&&typeof ACC_PETTY_CAT_CODES!=='undefined'){
      // Payment, not Journal: cash genuinely leaves the petty cash float.
      // Journal is for entries where no money moves, such as provisions.
      accAutoPost({type:'Payment', date:gv('pce-date'), partyName:desc,
        debitCode:ACC_PETTY_CAT_CODES[cat]||'4110', creditCode:'1101', amount:amount,
        narration:'Petty cash — '+cat+' — '+desc, sourceType:'petty_cash_expense', sourceId:res[0].id});
    }
  }catch(e){toast('Error: '+e.message,'error');}
  finally{ pcLockSheet(false); }
}

// ── SCAN & PAY (dashboard QR button) ───────────────────────
// Lets someone scan a vendor's UPI QR straight from the dashboard,
// pay them from their own phone's UPI app (no RazorpayX account
// needed — that's the separate automatic-payout flow above), and
// record the petty cash expense with the UTR once they're back.
// Opens the normal "Record Expense" sheet, preselects UPI, and swaps
// its Save button for the pay-then-confirm flow below.
async function dashScanAndPay(){
  if(typeof showApp==='function') showApp('petty-cash');
  try{ await initPettyCash(); }catch(e){}
  if(typeof pcOpenExpense!=='function') return;
  pcOpenExpense();
  var upiRadio=document.querySelector('input[name="pce-paymethod"][value="upi"]');
  if(upiRadio) upiRadio.checked=true;
  if(typeof pcTogglePayMethod==='function') pcTogglePayMethod();
  var foot=document.getElementById('pc-sheet-foot');
  if(foot) foot.innerHTML=
    '<button class="btn btn-outline" onclick="closeSheet(\'ov-pc\',\'sh-pc\')">Cancel</button>'+
    '<button class="btn btn-navy" onclick="pcSaveExpense()">&#128241; Pay &amp; Save</button>';
  // Pay & Save now records the expense and triggers the automatic
  // Cashfree UPI payout exactly like the regular Save button does
  // (pcSaveExpense handles both) — no more browser-triggered upi://pay
  // deep link, which UPI apps' anti-fraud rules reliably declined. If
  // the payout isn't configured yet or fails, the expense is still
  // recorded (payout_status='pending'/'failed') and can be settled
  // manually with the per-row "Add UTR" button once paid by hand.
  if(typeof pcOpenQRScanner==='function') pcOpenQRScanner();
}

// Kept for reference / as a fallback manual flow (e.g. if a company
// hasn't set up Cashfree payouts and would rather pay via a UPI app
// deep link than wait and add the UTR later) — no longer wired to the
// "Pay & Save" button by default; see dashScanAndPay above.
function pcPayAndSave(){
  if(typeof canAccess==='function' && !canAccess('petty-cash','edit')){toast('You do not have permission to record expenses','error');return;}
  var emp=gv('pce-emp'), cat=gv('pce-cat'), amount=parseFloat(gv('pce-amount')), desc=gv('pce-desc');
  if(!emp){toast('Select employee','warning');return;}
  if(!cat){toast('Select category','warning');return;}
  if(!amount||amount<=0){toast('Enter valid amount','warning');return;}
  if(!desc){toast('Description required','warning');return;}
  var allocations=pcComputeAllocations();
  if(!allocations.length){toast('Select at least one project','warning');return;}
  var dist=(document.querySelector('input[name="pce-dist"]:checked')||{value:'equal'}).value;
  var upiId=gv('pce-upi-id');
  if(!upiId){toast('Scan a QR code or enter a UPI ID / mobile number','warning');return;}
  var bal=pcEmpBal(emp);
  if(amount>bal){toast('Insufficient balance. Available: '+pcFmt(bal),'warning');}

  PC_PENDING_PAY={
    emp:emp, cat:cat, amount:amount, desc:desc, allocations:allocations, method:dist,
    date:gv('pce-date'), bill:gv('pce-bill'), remarks:gv('pce-remarks'),
    upiId:upiId, payeeName:gv('pce-upi-name')||''
  };

  // Goes straight to the manual pay-and-confirm screen rather than
  // trying a upi://pay deep link first. That was tried three ways
  // (full prefill, with a transaction reference, amount left for the
  // person to type themselves) and every version got the same "declined
  // for security reasons" response from the UPI app — strong evidence
  // this isn't about which parameters the link carries at all, but that
  // UPI apps don't treat a browser-triggered payment intent as a
  // trusted source in the first place (matches Google's own UPI-for-web
  // docs: a plain upi://pay link isn't the sanctioned integration route
  // without being a verified NPCI merchant). Opening a specific app is
  // still offered from the confirm screen as a secondary "worth a try"
  // option, since it may still work in less strict apps.
  pcShowUtrConfirm();
}

// Scheme prefixes for each app's own UPI deep link, each followed by
// the same ?pa=&pn=&am=&cu=INR&tn= query string built in pcLaunchUpiApp.
// "Other UPI App" falls back to the generic upi://pay scheme, which
// still works standalone (e.g. for apps not listed here) and is where
// the OS's own picker — if the phone shows one — takes over.
var PC_UPI_APPS=[
  {label:'Google Pay', icon:'Ⓘ', scheme:'gpay://upi/pay'},
  {label:'PhonePe',    icon:'📱', scheme:'phonepe://pay'},
  {label:'Paytm',      icon:'💠', scheme:'paytmmp://pay'},
  {label:'BHIM',       icon:'🇮🇳', scheme:'bhim://pay'},
  {label:'Other UPI App', icon:'🏦', scheme:'upi://pay'}
];

function pcShowUpiAppChooser(){
  var p=PC_PENDING_PAY; if(!p) return;
  var title=document.getElementById('pc-sheet-title'); if(title) title.textContent='Try a UPI App';
  var body=document.getElementById('pc-sheet-body');
  var foot=document.getElementById('pc-sheet-foot');
  if(!body||!foot) return;
  body.innerHTML=
    '<div style="text-align:center;padding:4px 0 14px;">'+
      '<div style="font-size:15px;font-weight:800;margin-bottom:4px;">Pay '+pcFmt(p.amount)+' to '+(p.payeeName||p.upiId)+'</div>'+
      '<div style="font-size:12px;color:var(--text3);">These often get blocked (see previous screen) but are worth a try — pick an app</div>'+
    '</div>'+
    PC_UPI_APPS.map(function(a,i){
      return '<button type="button" onclick="pcOpenChosenUpiApp('+i+')" style="width:100%;display:flex;align-items:center;gap:10px;background:var(--bg);color:var(--text);border:1.5px solid var(--border);border-radius:10px;padding:12px 14px;font-size:13px;font-weight:700;cursor:pointer;margin-bottom:8px;">'+
        '<span style="font-size:18px;">'+a.icon+'</span>'+a.label+
      '</button>';
    }).join('');
  foot.innerHTML='<button class="btn btn-outline" onclick="pcShowUtrConfirm()">Back</button>';
}

function pcOpenChosenUpiApp(i){
  var p=PC_PENDING_PAY; if(!p) return;
  var app=PC_UPI_APPS[i]; if(!app) return;
  p.upiScheme=app.scheme;
  pcLaunchUpiApp(p);
  // The tab is about to lose focus to the chosen app; show the
  // confirm-and-enter-UTR step right away so it's waiting when the
  // person comes back (a blocked/failed app launch just leaves this
  // step showing, with a button to try opening the app again).
  pcShowUtrConfirm();
}

// Deliberately omits "am" (amount) and "tr" (transaction reference).
// UPI apps' fraud filters treat a pre-filled-amount request to a
// personal/non-merchant VPA, launched from a website, as the exact
// shape of a fake-invoice scam — that's what was triggering "declined
// for security reasons" even with a valid tr, per Google's own
// developer docs (a raw upi://pay link isn't the sanctioned way to
// collect payment from a website without being a verified NPCI
// merchant). Opening with just who to pay, and letting the amount be
// typed inside the app, reads as an ordinary person-initiated payment
// instead and isn't blocked the same way.
function pcLaunchUpiApp(p){
  var uri=(p.upiScheme||'upi://pay')+'?pa='+encodeURIComponent(p.upiId)+
    '&pn='+encodeURIComponent(p.payeeName||'Vendor')+
    '&cu=INR&tn='+encodeURIComponent((p.desc||'').slice(0,50));
  window.location.href=uri;
}

function pcShowUtrConfirm(){
  var p=PC_PENDING_PAY; if(!p) return;
  var title=document.getElementById('pc-sheet-title'); if(title) title.textContent='Pay & Confirm';
  var body=document.getElementById('pc-sheet-body');
  var foot=document.getElementById('pc-sheet-foot');
  if(!body||!foot) return;
  body.innerHTML=
    '<div style="text-align:center;padding:6px 0 14px;">'+
      '<div style="font-size:15px;font-weight:800;margin-bottom:4px;">Pay '+pcFmt(p.amount)+' to '+(p.payeeName||p.upiId)+'</div>'+
      '<div style="font-size:12px;color:var(--text3);">UPI apps block payment links coming from a website, so open your own UPI app and pay using these details</div>'+
    '</div>'+
    '<div style="background:var(--bg);border:1px solid var(--border);border-radius:10px;padding:10px 12px;margin-bottom:14px;">'+
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">'+
        '<div style="font-size:12.5px;"><span style="color:var(--text3);">Amount</span> <b style="font-size:14px;">'+pcFmt(p.amount)+'</b></div>'+
        '<button type="button" onclick="pcCopyAmount()" style="flex-shrink:0;background:var(--card-bg);border:1px solid var(--border);border-radius:6px;padding:5px 10px;font-size:10.5px;font-weight:700;cursor:pointer;color:var(--text);">Copy</button>'+
      '</div>'+
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">'+
        '<div style="font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"><span style="color:var(--text3);">UPI ID</span> <b>'+p.upiId+'</b></div>'+
        '<button type="button" onclick="pcCopyUpiId()" style="flex-shrink:0;background:var(--card-bg);border:1px solid var(--border);border-radius:6px;padding:5px 10px;font-size:10.5px;font-weight:700;cursor:pointer;color:var(--text);">Copy</button>'+
      '</div>'+
    '</div>'+
    '<button type="button" onclick="pcShowUpiAppChooser()" style="width:100%;background:none;color:var(--navy);border:1px solid var(--border);border-radius:8px;padding:9px;font-size:11.5px;font-weight:700;cursor:pointer;margin-bottom:14px;">&#128241; Try Opening a UPI App (may not work)</button>'+
    '<label class="flbl">UTR / Transaction Reference No.</label>'+
    '<input class="finp" id="pc-pay-utr" placeholder="e.g. 309812345678" autocomplete="off">'+
    '<div style="font-size:10.5px;color:var(--text3);margin-top:4px;">Find this on your UPI app\'s payment success screen or SMS, after you\'ve paid. No UTR yet? Save now and add it later from the list.</div>';
  foot.innerHTML=
    '<button class="btn btn-outline" onclick="pcCancelPendingPay()">Cancel</button>'+
    '<button class="btn btn-green" onclick="pcConfirmUtrAndSave()">&#10003; Confirm &amp; Save</button>';
}

function pcCopyUpiId(){
  var p=PC_PENDING_PAY; if(!p) return;
  if(navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(p.upiId)
      .then(function(){ toast('UPI ID copied','success'); })
      .catch(function(){ toast('Could not copy — the UPI ID is '+p.upiId,'warning'); });
  } else {
    toast('Could not copy — the UPI ID is '+p.upiId,'warning');
  }
}

function pcCopyAmount(){
  var p=PC_PENDING_PAY; if(!p) return;
  var val=p.amount.toFixed(2);
  if(navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(val)
      .then(function(){ toast('Amount copied','success'); })
      .catch(function(){ toast('Could not copy — the amount is '+pcFmt(p.amount),'warning'); });
  } else {
    toast('Could not copy — the amount is '+pcFmt(p.amount),'warning');
  }
}

function pcCancelPendingPay(){
  PC_PENDING_PAY=null;
  closeSheet('ov-pc','sh-pc');
}

async function pcConfirmUtrAndSave(){
  var p=PC_PENDING_PAY; if(!p) return;
  var utr=gv('pc-pay-utr');
  try{
    var res=await sbInsert('petty_cash_expenses',{
      emp_id:p.emp,category:p.cat,amount:p.amount,date:p.date,
      project:p.allocations.map(function(a){return a.name;}).join(', '),
      project_ids:JSON.stringify(p.allocations.map(function(a){return a.id;})),
      project_allocations:JSON.stringify(p.allocations),
      distribution_method:p.allocations.length>1?p.method:null,
      description:p.desc,bill_no:p.bill,remarks:p.remarks,
      payout_status: utr ? 'success' : 'pending',
      payout_utr: utr||null,
      payee_upi_id:p.upiId, payee_name:p.payeeName||null
    });
    PC_PENDING_PAY=null;
    closeSheet('ov-pc','sh-pc');await initPettyCash();
    toast(utr ? ('Payment confirmed — expense recorded: '+pcFmt(p.amount)) : ('Expense recorded — add the UTR later from the list once you have it'),'success');

    if(res&&res[0]&&typeof accAutoPost==='function'&&typeof ACC_PETTY_CAT_CODES!=='undefined'){
      accAutoPost({type:'Payment', date:p.date, partyName:p.desc,
        debitCode:ACC_PETTY_CAT_CODES[p.cat]||'4110', creditCode:'1101', amount:p.amount,
        narration:'Petty cash — '+p.cat+' — '+p.desc+(utr?' · UPI UTR '+utr:''), sourceType:'petty_cash_expense', sourceId:res[0].id});
    }
  }catch(e){toast('Error: '+e.message,'error');}
}

// Lets a pending (or failed) UPI expense pick up its UTR after the
// fact — used both as the follow-up to "save now, add later" above
// and for entries that came through the automatic RazorpayX payout
// flow if its webhook never reported back.
async function pcAddUtr(id){
  if(typeof canAccess==='function' && !canAccess('petty-cash','edit')){toast('You do not have permission to edit this entry','error');return;}
  var row=PC_EXP.find(function(e){return e.id===id;});
  if(!row) return;
  var utr=prompt('Enter the UTR / transaction reference number for this payment:', row.payout_utr||'');
  if(utr===null) return;
  utr=utr.trim();
  if(!utr){toast('UTR cannot be empty','warning');return;}
  try{
    await sbUpdate('petty_cash_expenses', id, {payout_status:'success', payout_utr:utr});
    row.payout_status='success'; row.payout_utr=utr;
    pcRenderList();
    toast('UTR saved','success');
  }catch(e){toast('Error: '+e.message,'error');}
}

function pcLinkedMsg(row){
  return 'This petty cash expense has been attached to a '+(row.linked_kind==='work_advance'?'party advance':'party bill payment')+' (it already counts as that payment). Delete that payment/advance first \u2014 the expense will then come back here as a normal expense.';
}
async function pcDeleteEntry(id,type){
  // Belt-and-braces alongside the delete button itself being hidden in
  // pcRenderList() when pcCanDeleteEntry() is false — this was previously
  // missing entirely (button AND function), so unchecking Delete for an
  // employee in Access Control had no effect at all: they could still
  // see and use the delete button on every entry. pcCanDeleteEntry also
  // covers the "Edit/Delete Own (5 min)" self-window exception.
  var row=(type==='in'?PC_IN:PC_EXP).find(function(x){return x.id===id;});
  if(!pcCanDeleteEntry(row||{})){toast('You do not have permission to delete this entry','error');return;}
  if(type!=='in' && row && row.linked_id){ alert(pcLinkedMsg(row)); return; }
  // Warn if this funding came from a loan — deleting it here leaves the
  // loan itself in place, so the two records would disagree.
  if(row&&row.funded_by_type==='loan'){
    if(!confirm('This funding entry was created automatically from a loan.\n\nDeleting it here removes the petty cash credit but keeps the loan record. To remove both, delete the loan in the Loans module instead.\n\nDelete anyway?'))return;
  } else {
    if(!confirm('Delete this entry?'))return;
  }
  var table=type==='in'?'petty_cash_in':'petty_cash_expenses';
  try{
    await sbDelete(table,id);
    if(typeof accCleanupVouchersForSource==='function')accCleanupVouchersForSource(id);
    if(type==='in')PC_IN=PC_IN.filter(function(i){return i.id!==id;});
    else PC_EXP=PC_EXP.filter(function(e){return e.id!==id;});
    pcRefresh();toast('Deleted','success');
  }catch(e){toast('Error: '+e.message,'error');}
}

// ── EDIT ENTRY (within the 5-minute self-window, or full edit rights) ──
// Deliberately its own small form rather than reopening the full
// Fund/Record sheets — those also drive a one-time employee-to-employee
// transfer leg, a multi-project split and the UPI payout flow, which are
// safe to run once on create but risky to blindly rerun against an entry
// that may already have downstream state (the transfer's other leg, a
// payout in flight). So this covers the common "wrong employee, amount
// or category — fix it" case, and declines — pointing at delete-and-redo
// instead — for entries too entangled to safely patch in place.
var PC_EDITING=null; // {id, type} of the entry currently open for edit

function pcEdAllocs(row){ var a=[]; try{ a=row.project_allocations?(typeof row.project_allocations==='string'?JSON.parse(row.project_allocations):row.project_allocations):[]; }catch(e){} return Array.isArray(a)?a:[]; }
var PC_ED_CUSTOM={};
function pcEdProjectsHtml(row){
  var cur=pcEdAllocs(row), curIds={}; PC_ED_CUSTOM={};
  cur.forEach(function(a){ curIds[a.id]=1; PC_ED_CUSTOM[a.id]=parseFloat(a.amount)||0; });
  if(!cur.length){ // older entries: fall back to project_ids / name
    var ids=[]; try{ids=row.project_ids?JSON.parse(row.project_ids):[];}catch(e){}
    ids.forEach(function(id){curIds[id]=1;});
  }
  var method=(row.distribution_method==='contract')?'contract':(cur.length>1?'custom':'equal');
  var lab=function(id,name,contract,office){
    return '<label style="display:flex;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid var(--border);font-size:12.5px;font-weight:'+(office?800:600)+';cursor:pointer;">'+
      '<input type="checkbox" class="pce-ed-chk" value="'+id+'" data-name="'+String(name||'').replace(/"/g,'&quot;')+'" data-contract="'+contract+'"'+(curIds[id]?' checked':'')+' style="width:16px;height:16px;" onchange="pcEdUpdateAlloc(\'chk\')">'+(office?'&#127970; Office':(name||'Unnamed'))+'</label>';
  };
  var list=lab('office','Office',0,true)+entryProjects(PC_PROJS).map(function(p){ return lab(p.id,p.short_name||p.name,parseFloat(p.contract_value)||0,false); }).join('');
  var rd=function(v,l){ return '<label style="flex:1;display:flex;align-items:center;gap:5px;background:var(--bg);border:1.5px solid var(--border);border-radius:8px;padding:7px 8px;font-size:11px;font-weight:700;cursor:pointer;"><input type="radio" name="pce-ed-dist" value="'+v+'"'+(method===v?' checked':'')+' onchange="pcEdUpdateAlloc()">'+l+'</label>'; };
  return '<label class="flbl">Project(s) *</label>'+
    '<div style="max-height:180px;overflow-y:auto;border:1px solid var(--border);border-radius:8px;padding:6px 10px;margin-bottom:10px;">'+list+'</div>'+
    '<div id="pce-ed-dist-wrap" style="display:none;margin-bottom:10px;"><label class="flbl">Distribute Expense Across Projects</label>'+
      '<div style="display:flex;gap:6px;margin-bottom:8px;">'+rd('equal','Equal')+rd('contract','Contract ratio')+rd('custom','Custom amounts')+'</div>'+
      '<div id="pce-ed-alloc-box" style="background:var(--bg);border-radius:8px;padding:8px 10px;font-size:11px;"></div></div>';
}
function pcEdCompute(){
  var amtEl=document.getElementById('pce-ed-amount');
  var amount=parseFloat(amtEl&&amtEl.value)||0;
  var method=(document.querySelector('input[name="pce-ed-dist"]:checked')||{value:'equal'}).value;
  var chosen=Array.prototype.slice.call(document.querySelectorAll('.pce-ed-chk:checked')).map(function(c){ return {id:c.value,name:c.getAttribute('data-name'),contract:parseFloat(c.getAttribute('data-contract'))||0}; });
  if(!chosen.length) return {allocs:[],method:'equal'};
  if(chosen.length===1) return {allocs:[{id:chosen[0].id,name:chosen[0].name,amount:amount}],method:'equal'};
  if(method==='custom') return {allocs:chosen.map(function(p){return {id:p.id,name:p.name,amount:Math.round((parseFloat(PC_ED_CUSTOM[p.id])||0)*100)/100};}),method:'custom'};
  if(method==='contract'){
    var tc=chosen.reduce(function(s,p){return s+p.contract;},0);
    if(tc>0) return {allocs:chosen.map(function(p){return {id:p.id,name:p.name,amount:Math.round(amount*(p.contract/tc)*100)/100};}),method:'contract'};
  }
  var share=Math.round((amount/chosen.length)*100)/100;
  return {allocs:chosen.map(function(p){return {id:p.id,name:p.name,amount:share};}),method:'equal'};
}
function pcEdUpdateAlloc(from){
  var wrap=document.getElementById('pce-ed-dist-wrap'), box=document.getElementById('pce-ed-alloc-box'), amtEl=document.getElementById('pce-ed-amount');
  if(!wrap||!box) return;
  var n=document.querySelectorAll('.pce-ed-chk:checked').length;
  wrap.style.display=n>1?'block':'none';
  var method=(document.querySelector('input[name="pce-ed-dist"]:checked')||{value:'equal'}).value;
  var custom=(n>1&&method==='custom');
  if(amtEl) amtEl.readOnly=false;
  if(custom && (from==='chk'||from==='amt')){
    // Ticking/unticking a project, or typing a new total, re-shares that total equally among the ticked projects (custom amounts can then be tweaked)
    var total=parseFloat(amtEl&&amtEl.value)||0;
    var ids=Array.prototype.slice.call(document.querySelectorAll('.pce-ed-chk:checked')).map(function(c){return c.value;});
    var share=Math.floor(total/ids.length*100)/100, used=0;
    ids.forEach(function(id,i){ var v=(i===ids.length-1)?Math.round((total-used)*100)/100:share; PC_ED_CUSTOM[id]=v; used+=v; });
  }
  var r=pcEdCompute();
  if(custom){
    box.innerHTML=r.allocs.map(function(a){ return '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:3px 0;"><span style="font-weight:700;">'+pcProjShort(a.name)+'</span><input class="finp" type="number" style="margin:0;width:120px;text-align:right;" value="'+a.amount+'" oninput="PC_ED_CUSTOM[\''+a.id+'\']=parseFloat(this.value)||0;pcEdCustomSum()"></div>'; }).join('')+
      '<div style="display:flex;justify-content:space-between;border-top:1px solid var(--border);margin-top:4px;padding-top:4px;font-weight:900;"><span>Total</span><span id="pce-ed-split-total"></span></div>';
    r.allocs.forEach(function(a){ PC_ED_CUSTOM[a.id]=a.amount; });
    pcEdCustomSum(from==='amt'||from==='chk');
  } else {
    box.innerHTML=r.allocs.map(function(a){ return '<div style="display:flex;justify-content:space-between;padding:2px 0;"><span>'+pcProjShort(a.name)+'</span><span style="font-weight:800;color:#4A148C;">'+pcFmt(a.amount)+'</span></div>'; }).join('');
  }
}
function pcEdCustomSum(keepAmt){
  var s=0; Object.keys(PC_ED_CUSTOM).forEach(function(k){ if(document.querySelector('.pce-ed-chk[value="'+k+'"]:checked')) s+=parseFloat(PC_ED_CUSTOM[k])||0; });
  var el=document.getElementById('pce-ed-split-total'); if(el) el.textContent=pcFmt(s);
  var amtEl=document.getElementById('pce-ed-amount'); if(amtEl&&!keepAmt) amtEl.value=Math.round(s*100)/100;
}
function pcOpenEditEntry(id,type){
  var row=(type==='in'?PC_IN:PC_EXP).find(function(x){return x.id===id;});
  if(!row){toast('Entry not found','error');return;}
  if(!pcCanEditEntry(row)){toast('You do not have permission to edit this entry','error');return;}
  if(type!=='in' && row.linked_id){ alert(pcLinkedMsg(row)); return; }

  if(type==='in'){
    if(row.funded_by_type==='emp'||row.funded_by_type==='transfer_out'||row.funded_by_type==='loan'){
      toast('This funding entry is linked to a '+(row.funded_by_type==='loan'?'loan':'transfer')+' and can’t be edited here — delete it and record it again instead.','warning');
      return;
    }
  } else {
    var allocs=[]; try{ allocs=row.project_allocations?JSON.parse(row.project_allocations):[]; }catch(e){}
    if(row.payout_status==='success'||row.payout_status==='processing'){toast('This expense’s UPI payout is already '+(row.payout_status==='success'?'completed':'in progress')+' — it can’t be edited here.','warning');return;}
  }

  PC_EDITING={id:id,type:type};
  openSheet('ov-pc','sh-pc');
  var title=document.getElementById('pc-sheet-title'); if(title) title.textContent = type==='in'?'Edit Funding':'Edit Expense';
  var esc=function(s){return (s||'').replace(/"/g,'&quot;');};

  if(type==='in'){
    document.getElementById('pc-sheet-body').innerHTML=
      '<label class="flbl">Employee *</label><select class="fsel" id="pce-ed-emp"><option value="">Select employee...</option>'+
        PC_EMPS.map(function(e){return '<option value="'+e.empId+'"'+(e.empId===row.emp_id?' selected':'')+'>'+e.name+(e.dept?' ('+e.dept+')':'')+'</option>';}).join('')+'</select>'+
      '<label class="flbl">Amount (₹) *</label><input class="finp" id="pce-ed-amount" type="number" value="'+(row.amount||'')+'">'+
      '<label class="flbl">Funded By</label><select class="fsel" id="pce-ed-src">'+
        '<option value="bank"'+(row.funded_by_type==='bank'?' selected':'')+'>Company — Bank</option>'+
        '<option value="cash"'+(row.funded_by_type!=='bank'?' selected':'')+'>Company — Cash in Hand</option>'+
      '</select>'+
      '<label class="flbl">Date</label><input class="finp" id="pce-ed-date" type="date" value="'+(row.date||'')+'">'+
      '<label class="flbl">Purpose</label><input class="finp" id="pce-ed-purpose" value="'+esc(row.purpose)+'">'+
      '<label class="flbl">Remarks</label><input class="finp" id="pce-ed-remarks" value="'+esc(row.remarks)+'">';
  } else {
    document.getElementById('pc-sheet-body').innerHTML=
      '<label class="flbl">Employee *</label><select class="fsel" id="pce-ed-emp"><option value="">Select employee...</option>'+
        PC_EMPS.map(function(e){return '<option value="'+e.empId+'"'+(e.empId===row.emp_id?' selected':'')+'>'+e.name+'</option>';}).join('')+'</select>'+
      '<label class="flbl">Category *</label><select class="fsel" id="pce-ed-cat"><option value="">Select...</option>'+
        pcCats().map(function(c){return '<option value="'+esc(c)+'"'+(c===row.category?' selected':'')+'>'+c+'</option>';}).join('')+'<option disabled>──────────</option><option value="__cat_edit__" data-type="pettycash">&#9998; Add / Edit list…</option></select>'+
      '<label class="flbl">Amount (₹) *</label><input class="finp" id="pce-ed-amount" type="number" value="'+(row.amount||'')+'" oninput="pcEdUpdateAlloc(\'amt\')">'+
      pcEdProjectsHtml(row)+
      '<label class="flbl">Date</label><input class="finp" id="pce-ed-date" type="date" value="'+(row.date||'')+'">'+
      '<label class="flbl">Description *</label><input class="finp" id="pce-ed-desc" value="'+esc(row.description)+'">'+
      '<label class="flbl">Bill/Receipt No</label><input class="finp" id="pce-ed-bill" value="'+esc(row.bill_no)+'">'+
      '<label class="flbl">Remarks</label><input class="finp" id="pce-ed-remarks" value="'+esc(row.remarks)+'">'+
      '<div style="font-size:10.5px;color:var(--text3);margin-top:2px;">Payment method isn’t editable here.</div>';
    setTimeout(pcEdUpdateAlloc,0);
  }
  document.getElementById('pc-sheet-foot').innerHTML=
    '<button class="btn btn-outline" onclick="closeSheet(\'ov-pc\',\'sh-pc\')">Cancel</button>'+
    '<button class="btn btn-navy" onclick="pcSaveEditEntry()">✎ Save Changes</button>';
}

async function pcSaveEditEntry(){
  var ed=PC_EDITING; if(!ed){toast('Nothing to save','error');return;}
  var row=(ed.type==='in'?PC_IN:PC_EXP).find(function(x){return x.id===ed.id;});
  if(!row){toast('Entry not found','error');return;}
  // Re-checked here, not just when the sheet was opened — the 5-minute
  // window can lapse while the form is sitting open.
  if(!pcCanEditEntry(row)){toast('The 5-minute edit window for this entry has passed','error');return;}

  var newAlloc=null;
  if(ed.type==='exp'){
    newAlloc=pcEdCompute();
    if(!newAlloc.allocs.length){toast('Select at least one project','warning');return;}
  }
  var emp=gv('pce-ed-emp'), amount=newAlloc&&newAlloc.method==='custom'?newAlloc.allocs.reduce(function(s,a){return s+a.amount;},0):parseFloat(gv('pce-ed-amount'));
  if(!emp){toast('Select employee','warning');return;}
  if(!amount||amount<=0){toast('Enter valid amount','warning');return;}
  var date=gv('pce-ed-date')||row.date;

  try{
    var updates, narration, debitCode, creditCode, voucherType, partyName;
    if(ed.type==='in'){
      var src=gv('pce-ed-src')||'bank';
      var srcLabel = src==='bank' ? 'Company — Bank' : 'Company — Cash in Hand';
      updates={emp_id:emp, amount:amount, date:date,
        purpose:gv('pce-ed-purpose'), remarks:gv('pce-ed-remarks'),
        funded_by:srcLabel, funded_by_type:src};
      await sbUpdate('petty_cash_in', ed.id, updates);
      voucherType='Contra'; debitCode='1101'; creditCode=(src==='cash'?'1001':'1002');
      partyName=pcEmpName(emp);
      narration='Petty cash funded to '+partyName+' from '+srcLabel+(updates.purpose?' — '+updates.purpose:'')+' (edited)';
    } else {
      var cat=gv('pce-ed-cat'), desc=gv('pce-ed-desc');
      if(!cat){toast('Select category','warning');return;}
      if(!desc){toast('Description required','warning');return;}
      updates={emp_id:emp, category:cat, amount:amount, date:date,
        description:desc, bill_no:gv('pce-ed-bill'), remarks:gv('pce-ed-remarks')};
      updates.project=newAlloc.allocs.map(function(p){return p.name;}).join(', ');
      updates.project_ids=JSON.stringify(newAlloc.allocs.map(function(p){return p.id;}));
      updates.project_allocations=JSON.stringify(newAlloc.allocs);
      updates.distribution_method=newAlloc.allocs.length>1?(newAlloc.method==='custom'?'equal':newAlloc.method):null;
      await sbUpdate('petty_cash_expenses', ed.id, updates);
      voucherType='Payment';
      debitCode=(typeof ACC_PETTY_CAT_CODES!=='undefined'&&ACC_PETTY_CAT_CODES[cat])||'4110';
      creditCode='1101'; partyName=desc;
      narration='Petty cash — '+cat+' — '+desc+' (edited)';
    }

    // Keep the GL in sync with the corrected figures: drop the voucher(s)
    // this entry originally posted and re-post fresh ones from the
    // updated amount/employee/category. accCleanupVouchersForSource
    // matches by source_id, which stays this same entry's id throughout
    // (only its contents changed, not its identity), so this is the same
    // cleanup-then-repost pattern pcDeleteEntry already relies on, not
    // new voucher-patching logic.
    if(typeof accCleanupVouchersForSource==='function') await accCleanupVouchersForSource(ed.id);
    if(typeof accAutoPost==='function'){
      await accAutoPost({type:voucherType, date:date, partyName:partyName,
        debitCode:debitCode, creditCode:creditCode, amount:amount,
        narration:narration, sourceType:(ed.type==='in'?'petty_cash_in':'petty_cash_expense'), sourceId:ed.id});
    }

    PC_EDITING=null;
    closeSheet('ov-pc','sh-pc');
    await initPettyCash();
    toast('Entry updated','success');
  }catch(e){toast('Error: '+e.message,'error');}
}

// ── ACCOUNTS ──────────────────────────────────────────────
// The Accounts module (initAccounts, accSwitchTab, accDash, accCoa,
// vouchers, Chart of Accounts, auto-posting, backfill, default COA
// seeding, etc.) is defined inline in index.html. It was previously
// duplicated here, and because this file loads AFTER index.html's
// inline scripts, the stale copies here silently overrode every newer
// fix (tab bar rendering, Setup Default Accounts, Backfill from
// History). Do not re-add Accounts functions to this file.
