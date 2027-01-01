// ═══════════════════════════════════════════
// REGISTRY.JS — Master Registry Module
// ═══════════════════════════════════════════

var VENDORS=[], MATERIALS=[], SUBCONTRACTORS=[], LABOURERS=[], USERS=[], PROJECTS=[];
var vendorCatFilter='all', matCatFilter='all', scCatFilter='all', labCatFilter='all', userRoleFilter='all';
var currentPage='vendors';
var vendorMatRates=[];
var PAY_EARN_ID=0, PAY_DED_ID=0;
var _syncInterval=null, _deletedIds={};

var ROLE_IC={admin:'&#128084;',pm:'&#127959;',engineer:'&#9881;&#65039;',qhse:'&#128203;',finance:'&#128178;',viewer:'&#128065;'};

var CAT_DATA={
  // No built-in defaults: every list starts empty and is built by the company
  // in Master Registry.
  vendor:[], material:[], sc:[], role:[], dept:[], uom:[], labour:[], resource:[], leave:[], pettycash:[], partytype:[], pdfsign:[], overheadhead:[]
};

// Built-in units: always present, can't be duplicated, deleted or disabled. Extra units can be added/removed.
var UOM_BUILTIN=['Cum','Sqm','Rmt','Nos','MT','Kg','Hours','Liters'];
var RESCAT_BUILTIN=['Material','Labour','Machinery','Subcontractor'];
var LEAVE_BUILTIN=['Casual Leave','Earned Leave','Sick Leave','Compulsory Off'];
function leaveMerge(list){ return catBuiltinMerge(list,LEAVE_BUILTIN,'leave','\ud83c\udf34'); }
function uomMerge(list){ return catBuiltinMerge(list,UOM_BUILTIN,'uom','\ud83d\udccf'); }
function rescatMerge(list){ return catBuiltinMerge(list,RESCAT_BUILTIN,'resource','\ud83d\udd16'); }
function catBuiltinMerge(list,BUILTIN,kind,icon){
  list=Array.isArray(list)?list:[];
  var out=[];
  BUILTIN.forEach(function(n){
    var k=n.toLowerCase();
    var hit=list.find(function(u){return String(u.name||'').toLowerCase().trim()===k;});
    if(hit){ hit.name=n; hit.active=true; hit.builtin=true; out.push(hit); }
    else out.push({id:kind+'-builtin-'+k,icon:icon,name:n,desc:'Built-in',color:'#37474F',count:0,active:true,builtin:true});
  });
  list.forEach(function(u){
    var k=String(u.name||'').toLowerCase().trim();
    if(!BUILTIN.some(function(n){return n.toLowerCase()===k;})) out.push(u);   // DB duplicates of a built-in collapse into it
  });
  return out;
}
CAT_DATA.uom=uomMerge(CAT_DATA.uom);
CAT_DATA.resource=rescatMerge(CAT_DATA.resource);
CAT_DATA.leave=leaveMerge(CAT_DATA.leave);
var catSectionMap={vendor:'vendor-cats',material:'material-cats',sc:'sc-cats',uom:'uom-cats',role:'role-cats',dept:'dept-cats',labour:'labour-cats',resource:'resource-cats',leave:'leave-cats',pettycash:'pettycash-cats',partytype:'partytype-cats',pdfsign:'pdfsign-cats',overheadhead:'overheadhead-cats'};

function catKey(name){ return (name||'').toLowerCase().trim(); }

async function initRegistry(){
  await loadCategories();
  rebuildPills('vendor',  'vendor-cat-pills','var(--teal)',  filterVendors);
  rebuildPills('material','mat-cat-pills',   'var(--green)', filterMaterials);
  rebuildPills('sc',      'sc-cat-pills',    'var(--purple)',filterSC);
  rebuildPills('labour',  'lab-cat-pills',   '#E65100',      filterLabour);
  renderCatSection('vendor','vendor-cats');
  renderCatSection('material','material-cats');
  renderCatSection('sc','sc-cats');
  renderCatSection('uom','uom-cats');
  renderCatSection('role','role-cats');
  renderCatSection('dept','dept-cats');
  renderCatSection('leave','leave-cats');
  renderCatSection('pettycash','pettycash-cats');
  renderCatSection('partytype','partytype-cats');
  renderCatSection('pdfsign','pdfsign-cats');
  renderCatSection('overheadhead','overheadhead-cats');
  loadAllData();
}

// kycFields(row) — the KYC/DigiLocker columns are identical across
// vendors, subcontractors and labourers, so every mapper below spreads
// this in rather than repeating the same 8 keys 3 times. kycStatusLabel
// is a precomputed display string for openDetail's plain label/value
// table (which just stringifies whatever's in the field).
function kycFields(row){
  var statusText={pending:'Not Verified',verified:'✓ Verified'+(row.kyc_verified_by?' by '+row.kyc_verified_by:''),rejected:'✕ Rejected'+(row.kyc_remarks?' — '+row.kyc_remarks:'')};
  return {
    nameAsPerPan:row.name_as_per_pan||'', aadharDocUrl:row.aadhar_doc_url||'',
    panDocUrl:row.pan_doc_url||'', eduDocUrl:row.education_doc_url||'',
    kycStatus:row.kyc_status||'pending', kycVerifiedBy:row.kyc_verified_by||'',
    kycVerifiedAt:row.kyc_verified_at||'', kycRemarks:row.kyc_remarks||'',
    kycDigilockerName:row.kyc_digilocker_name||'', kycDigilockerDob:row.kyc_digilocker_dob||'', kycPhotoUrl:row.kyc_photo_url||'',
    kycStatusLabel:statusText[row.kyc_status||'pending']
  };
}
function mapVendor(v){
  return Object.assign({id:v.id,vendorId:v.vendor_id,name:v.name||'Unknown',cat:v.category||'',status:v.status||'active',rating:v.rating||0,
    gst:v.gst||'',pan:v.pan||'',aadhar:v.aadhar||'',contact:v.contact_person||'',phone:v.phone||'',email:v.email||'',address:v.address||'',
    brands:v.brands||'',payTerms:v.pay_terms||'',leadTime:v.lead_time||'',orders:v.total_orders||0,
    totalValue:v.total_value||0,materialRates:[],col:catColor(v.category)}, kycFields(v));
}
function mapMaterial(m){
  return {id:m.id,matId:m.mat_id,name:m.name,cat:m.category||'',code:m.code||'',unit:m.unit,uom:m.uom,spec:m.spec,col:catColor(m.category)};
}
function mapSC(s){
  return Object.assign({id:s.id,scId:s.sc_id,name:s.name||'Unknown',trade:s.trade||'',rating:s.rating||0,
    gst:s.gst||'',pan:s.pan||'',aadhar:s.aadhar||'',contact:s.contact_person||'',phone:s.phone||'',email:s.email||'',address:s.address||'',
    exp:s.experience||'',turnover:s.turnover||'',workers:s.workers||0,speciality:s.speciality||'',
    pbgAvail:s.pbg_available,emdAvail:s.emd_available,status:s.status||'active',projects:[],col:'#1565C0'}, kycFields(s));
}
function mapLabour(l){
  return Object.assign({id:l.id,labId:l.lab_id||l.id.slice(0,8).toUpperCase(),name:l.name||'Unknown',skill:l.skill||'',type:l.type||'unskilled',
    phone:l.phone||'',address:l.address||'',aadhar:l.aadhar||'',pan:l.pan||'',dailyRate:l.daily_rate||0,
    source:l.source||'direct',contractor:l.contractor||'',project:l.project||'',
    status:l.status||'active',joined:l.joined||'',bloodGroup:l.blood_group||'',remarks:l.remarks||''}, kycFields(l));
}
function catColor(cat){
  var colors={steel:'#C62828',cement:'#37474F',concrete:'#1565C0',structural:'#C62828',
    finishing:'#E65100',mep:'#F57F17',road:'#795548',safety:'#F57F17',
    formwork:'#1565C0',waterproofing:'#6A1B9A',electrical:'#F57F17',plant:'#00838F'};
  return colors[catKey(cat)]||'#37474F';
}

async function loadAllData(){
  try{
    var results=await Promise.all([
      sbFetch('vendors',      {select:'*',order:'created_at.desc'}),
      sbFetch('materials',    {select:'*',order:'created_at.desc'}),
      sbFetch('subcontractors',{select:'*',order:'created_at.desc'}),
      sbFetch('labourers',    {select:'*',order:'created_at.desc'}),
      sbFetch('employees',    {select:'*',order:'created_at.desc'}),
      sbFetch('projects',     {select:'*',order:'name.asc'}),
    ]);
    VENDORS        = Array.isArray(results[0]) ? results[0].map(mapVendor)    : [];
    MATERIALS      = Array.isArray(results[1]) ? results[1].map(mapMaterial)  : [];
    SUBCONTRACTORS = Array.isArray(results[2]) ? results[2].map(mapSC)        : [];
    LABOURERS      = Array.isArray(results[3]) ? results[3].map(mapLabour)    : [];
    // Employee Data Visibility ("Self"/"Department"/"All") previously had
    // no effect on the Registry's Users tab — it listed every employee
    // regardless of that setting, the same gap fixed in Site Cash Manager
    // (js/finance.js) and the Petty Expenses project tab (js/projects.js).
    // Scope the raw rows before mapping so a "Self Only" employee only
    // ever sees their own entry here.
    var usersRaw = (typeof empScoped==='function' && Array.isArray(results[4])) ? empScoped(results[4]) : results[4];
    USERS          = Array.isArray(usersRaw) ? usersRaw.map(mapEmployee)  : [];
    PROJECTS       = Array.isArray(results[5]) ? results[5]                   : [];
    renderVendors(); renderMaterials(); renderSC(); renderLabour(); renderUsers();
    updateAllStats();
  }catch(e){ toast('Failed to load data — check connection','error'); console.error(e); }
}

function renderVendors(list){
  list = list || VENDORS;
  var el=document.getElementById('vendor-list'); if(!el)return;
  var stBadge={approved:'b-green',active:'b-green','under-review':'b-amber',blacklisted:'b-red',rejected:'b-red'};
  el.innerHTML=list.map(function(v){
    return '<div class="reg-card" onclick="openDetail(\'vendor\',\''+v.id+'\')">' +
      '<div class="rc-accent" style="background:'+v.col+'"></div>' +
      '<div class="rc-body">' +
        '<div class="avatar" style="background:'+v.col+'">'+(v.name||'?').split(' ').map(function(w){return w[0]||'';}).join('').slice(0,2)+'</div>' +
        '<div class="rc-info">' +
          '<div class="rc-name">'+v.name+'</div>' +
          '<div class="rc-sub">'+(v.brands||'').split(',')[0]+'</div>' +
          '<div class="rc-tags"><span class="badge '+(stBadge[v.status]||'b-navy')+'">'+v.status+'</span><span class="badge b-navy">'+v.cat+'</span><span class="badge b-teal">\u2605 '+v.rating+'</span></div>' +
        '</div>' +
        '<div class="rc-right">' +
          '<div class="rc-id" style="color:'+v.col+'">'+(v.vendorId||v.id.slice(0,8))+'</div>' +

        '</div>' +
      '</div>' +
      '<div class="rc-footer" style="display:flex;align-items:center;gap:6px;"><span>\ud83d\udcde '+v.phone+'</span><span>Lead: '+v.leadTime+'</span><div style="margin-left:auto;display:flex;gap:4px;"><button onclick="openEditForm(\'vendor\',\''+v.id+'\')" style="background:#E3F2FD;color:#1565C0;border:none;border-radius:5px;padding:3px 9px;font-size:11px;font-weight:800;cursor:pointer;">&#9998; Edit</button><button onclick="if(confirm(\'Delete?\'))deleteRecord(\'vendor\',\''+v.id+'\')" style="background:#FFEBEE;color:#C62828;border:none;border-radius:5px;padding:3px 7px;font-size:11px;font-weight:800;cursor:pointer;">&#215;</button></div></div>' +
    '</div>';
  }).join('')||'<div style="text-align:center;padding:30px;color:var(--text3);">No vendors found</div>';
  var sv=document.getElementById('stat-v-total'); if(sv)sv.textContent=VENDORS.length;
}

function renderMaterials(list){
  list=list||MATERIALS;
  var el=document.getElementById('material-list'); if(!el)return;
  el.innerHTML=list.map(function(m){
    return '<div class="reg-card" onclick="openDetail(\'material\',\''+m.id+'\')">' +
      '<div class="rc-accent" style="background:'+m.col+'"></div>' +
      '<div class="rc-body">' +
        '<div class="avatar" style="background:'+m.col+';font-size:20px;">\ud83d\udce6</div>' +
        '<div class="rc-info">' +
          '<div class="rc-name">'+m.name+'</div>' +
          '<div class="rc-sub">'+(m.code||'—')+' \u00b7 '+(m.spec||'—')+'</div>' +
          '<div class="rc-tags"><span class="badge b-navy">'+m.cat+'</span></div>' +
        '</div>' +
        '<div class="rc-right">' +
          '<div class="rc-id" style="color:'+m.col+'">'+(m.matId||m.id.slice(0,8))+'</div>' +
          '<div style="font-size:11px;color:var(--text3);margin-top:4px;">'+(m.uom||'—')+'</div>' +
        '</div>' +
      '</div>' +
      '<div class="rc-footer" style="display:flex;justify-content:flex-end;gap:4px;"><button onclick="openEditForm(\'material\',\''+m.id+'\')" style="background:#E3F2FD;color:#1565C0;border:none;border-radius:5px;padding:3px 9px;font-size:11px;font-weight:800;cursor:pointer;">&#9998; Edit</button><button onclick="if(confirm(\'Delete?\'))deleteRecord(\'material\',\''+m.id+'\')" style="background:#FFEBEE;color:#C62828;border:none;border-radius:5px;padding:3px 7px;font-size:11px;font-weight:800;cursor:pointer;">&#215;</button></div>'+
    '</div>';
  }).join('')||'<div style="text-align:center;padding:30px;color:var(--text3);">No materials found</div>';
  var sm=document.getElementById('stat-m-total'); if(sm)sm.textContent=MATERIALS.length;
}

function renderSC(list){
  list=list||SUBCONTRACTORS;
  var el=document.getElementById('sc-list'); if(!el)return;
  el.innerHTML=list.map(function(s){
    return '<div class="reg-card" onclick="openDetail(\'sc\',\''+s.id+'\')">' +
      '<div class="rc-accent" style="background:'+s.col+'"></div>' +
      '<div class="rc-body">' +
        '<div class="avatar" style="background:'+s.col+'">'+(s.name||'?').split(' ').map(function(w){return w[0]||'';}).join('').slice(0,2)+'</div>' +
        '<div class="rc-info">' +
          '<div class="rc-name">'+s.name+'</div>' +
          '<div class="rc-sub">'+(s.speciality||'').split(',')[0]+'</div>' +
          '<div class="rc-tags"><span class="badge b-purple">'+s.trade+'</span>'+(s.pbgAvail?'<span class="badge b-teal">PBG \u2713</span>':'')+'</div>' +
        '</div>' +
        '<div class="rc-right">' +
          '<div class="rc-id" style="color:'+s.col+'">'+(s.scId||s.id.slice(0,8))+'</div>' +
          '<div style="font-size:9px;color:var(--text3);">'+s.workers+' workers</div>' +
        '</div>' +
      '</div>' +
      '<div class="rc-footer" style="display:flex;align-items:center;gap:6px;"><span>\ud83d\udcde '+s.phone+'</span><span>'+s.exp+'</span><div style="margin-left:auto;display:flex;gap:4px;"><button onclick="openEditForm(\'sc\',\''+s.id+'\')" style="background:#E3F2FD;color:#1565C0;border:none;border-radius:5px;padding:3px 9px;font-size:11px;font-weight:800;cursor:pointer;">&#9998; Edit</button><button onclick="if(confirm(\'Delete?\'))deleteRecord(\'sc\',\''+s.id+'\')" style="background:#FFEBEE;color:#C62828;border:none;border-radius:5px;padding:3px 7px;font-size:11px;font-weight:800;cursor:pointer;">&#215;</button></div></div>' +
    '</div>';
  }).join('')||'<div style="text-align:center;padding:30px;color:var(--text3);">No subcontractors found</div>';
  var st=document.getElementById('stat-sc-total'); if(st)st.textContent=SUBCONTRACTORS.length;
}

function renderLabour(list){
  list=list||LABOURERS;
  var el=document.getElementById('labour-list'); if(!el)return;
  var tc={'skilled':'#1565C0','semi-skilled':'#7B1FA2','unskilled':'#E65100'};
  el.innerHTML=list.map(function(l){
    var col=tc[l.type]||'#E65100';
    return '<div class="reg-card" onclick="openDetail(\'labour\',\''+l.id+'\')">' +
      '<div class="rc-accent" style="background:'+col+'"></div>' +
      '<div class="rc-body">' +
        '<div class="avatar" style="background:'+col+'">'+(l.name||'?').split(' ').map(function(w){return w[0]||'';}).join('').slice(0,2)+'</div>' +
        '<div class="rc-info">' +
          '<div class="rc-name">'+l.name+'</div>' +
          '<div class="rc-sub">'+(l.skill||'—')+(l.project?' \u00b7 '+l.project:'')+'</div>' +
        '</div>' +
        '<div class="rc-right">' +
          '<div class="rc-id" style="color:'+col+'">'+l.labId+'</div>' +
          '<div style="font-size:11px;font-weight:800;color:#1B5E20;margin-top:4px;">\u20b9'+Number(l.dailyRate||0).toLocaleString('en-IN')+'/day</div>' +
        '</div>' +
      '</div>' +
      '<div class="rc-footer" style="display:flex;align-items:center;gap:6px;"><span>\ud83d\udcde '+(l.phone||'\u2014')+'</span><span>'+l.skill+'</span><div style="margin-left:auto;display:flex;gap:4px;"><button onclick="openEditForm(\'labour\',\''+l.id+'\')" style="background:#E3F2FD;color:#1565C0;border:none;border-radius:5px;padding:3px 9px;font-size:11px;font-weight:800;cursor:pointer;">&#9998; Edit</button><button onclick="if(confirm(\'Delete?\'))deleteRecord(\'labour\',\''+l.id+'\')" style="background:#FFEBEE;color:#C62828;border:none;border-radius:5px;padding:3px 7px;font-size:11px;font-weight:800;cursor:pointer;">&#215;</button></div></div>' +
    '</div>';
  }).join('')||'<div style="text-align:center;padding:30px;color:var(--text3);">No labourers found</div>';
  var stTotal=document.getElementById('stat-lab-total'); if(stTotal)stTotal.textContent=LABOURERS.length;
}

function renderUsers(list){
  list=list||USERS;
  if(userRoleFilter!=='all') list=list.filter(function(u){return u.role===userRoleFilter||u.status===userRoleFilter;});
  var el=document.getElementById('user-list'); if(!el)return;
  var stBadge={active:'b-green',pending:'b-amber',inactive:'b-red',rejected:'b-red'};
  el.innerHTML=list.slice(0,50).map(function(u){
    var col=ROLE_COLORS[u.role]||'#37474F';
    return '<div class="reg-card" onclick="openDetail(\'user\',\''+u.id+'\')">' +
      '<div class="rc-accent" style="background:'+col+'"></div>' +
      '<div class="rc-body">' +
        '<div class="avatar" style="background:'+col+'">'+(u.name||'?').split(' ').map(function(w){return w[0]||'';}).join('').slice(0,2)+'</div>' +
        '<div class="rc-info" style="min-width:0;flex:1;">' +
          '<div class="rc-name" style="white-space:normal;word-break:break-word;">'+u.name+'</div>' +
          '<div class="rc-sub">'+(u.access||'—')+' \u00b7 '+(u.dept||'—')+'</div>' +
          '<div class="rc-tags"><span class="badge '+(stBadge[u.status]||'b-navy')+'">'+u.status+'</span></div>' +
        '</div>' +
        '<div class="rc-right" style="flex-shrink:0;"><div class="rc-id" style="color:'+col+'">'+(u.empId||u.employee_code||'—')+'</div></div>' +
      '</div>' +
      '<div class="rc-footer"><span>\ud83d\udcf1 '+(u.phone||'—')+'</span></div>' +
    '</div>';
  }).join('')||'<div style="text-align:center;padding:30px;color:var(--text3);">No users found</div>';
}

function filterVendors(cat,el){
  document.querySelectorAll('#vendor-cat-pills .pill').forEach(function(p){p.style.background='';p.style.borderColor='';p.style.color='';});
  if(el){el.style.background='var(--teal)';el.style.borderColor='var(--teal)';el.style.color='white';}
  vendorCatFilter=cat;
  renderVendors(cat==='all'?null:VENDORS.filter(function(v){return catKey(v.cat)===catKey(cat);}));
}
function filterMaterials(cat,el){
  document.querySelectorAll('#mat-cat-pills .pill').forEach(function(p){p.style.background='';p.style.borderColor='';p.style.color='';});
  if(el){el.style.background='var(--green)';el.style.borderColor='var(--green)';el.style.color='white';}
  matCatFilter=cat;
  renderMaterials(cat==='all'?null:MATERIALS.filter(function(m){return catKey(m.cat)===catKey(cat);}));
}
function filterSC(cat,el){
  document.querySelectorAll('#sc-cat-pills .pill').forEach(function(p){p.style.background='';p.style.borderColor='';p.style.color='';});
  if(el){el.style.background='var(--purple)';el.style.borderColor='var(--purple)';el.style.color='white';}
  scCatFilter=cat;
  renderSC(cat==='all'?null:SUBCONTRACTORS.filter(function(s){return catKey(s.trade)===catKey(cat);}));
}
function filterLabour(cat,el){
  document.querySelectorAll('#lab-cat-pills .pill').forEach(function(p){p.style.background='';p.style.borderColor='';p.style.color='';});
  if(el){el.style.background='#E65100';el.style.borderColor='#E65100';el.style.color='white';}
  labCatFilter=cat;
  renderLabour(cat==='all'?null:LABOURERS.filter(function(l){return catKey(l.skill)===catKey(cat);}));
}
function filterUsers(role,el){
  document.querySelectorAll('#user-role-pills .pill').forEach(function(p){p.style.background='';p.style.borderColor='';p.style.color='';});
  if(el){el.style.background='var(--rose)';el.style.borderColor='var(--rose)';el.style.color='white';}
  userRoleFilter=role; renderUsers();
}

function searchList(type,q){
  var ql=q.toLowerCase();
  if(type==='vendors')   renderVendors(VENDORS.filter(function(v){return v.name.toLowerCase().includes(ql)||v.cat.toLowerCase().includes(ql)||v.gst.toLowerCase().includes(ql);}));
  if(type==='materials') renderMaterials(MATERIALS.filter(function(m){return m.name.toLowerCase().includes(ql)||m.code.toLowerCase().includes(ql)||m.cat.toLowerCase().includes(ql);}));
  if(type==='sc')        renderSC(SUBCONTRACTORS.filter(function(s){return s.name.toLowerCase().includes(ql)||s.trade.toLowerCase().includes(ql);}));
  if(type==='labour')    renderLabour(LABOURERS.filter(function(l){return l.name.toLowerCase().includes(ql)||(l.skill||'').toLowerCase().includes(ql);}));
  if(type==='users')     renderUsers(USERS.filter(function(u){return u.name.toLowerCase().includes(ql)||u.role.includes(ql)||u.dept.toLowerCase().includes(ql);}));
}

function openAdd(){
  // currentPage is plural ('vendors','materials','subcontractors','labour')
  // openEditForm expects singular ('vendor','material','sc','labour')
  var typeMap={vendors:'vendor',materials:'material',subcontractors:'sc',labour:'labour'};
  var type=typeMap[currentPage];
  if(!type){toast('Select a section first','warning');return;}
  openEditForm(type, null);
}

function openDetail(type,id){
  var items={vendor:VENDORS,material:MATERIALS,sc:SUBCONTRACTORS,labour:LABOURERS,user:USERS};
  var item=(items[type]||[]).find(function(x){return x.id===id;});
  if(!item) return;
  var kycCols=[{k:'nameAsPerPan',l:'Name (as per PAN)'},{k:'kycStatusLabel',l:'KYC Status'}];
  var labels={
    vendor:  [{k:'vendorId',l:'Vendor ID'},{k:'name',l:'Name'},{k:'cat',l:'Category'},{k:'status',l:'Status'},{k:'gst',l:'GST No'},{k:'pan',l:'PAN No'},{k:'aadhar',l:'Aadhaar No'},{k:'contact',l:'Contact Person'},{k:'phone',l:'Phone'},{k:'email',l:'Email'},{k:'address',l:'Address'},{k:'brands',l:'Brands'},{k:'payTerms',l:'Pay Terms'},{k:'leadTime',l:'Lead Time'},{k:'rating',l:'Rating'}].concat(kycCols),
    material:[{k:'matId',l:'Material ID'},{k:'name',l:'Name'},{k:'cat',l:'Category'},{k:'code',l:'Code'},{k:'uom',l:'Unit'},{k:'spec',l:'Specification'}],
    sc:      [{k:'scId',l:'SC ID'},{k:'name',l:'Name'},{k:'trade',l:'Trade'},{k:'status',l:'Status'},{k:'gst',l:'GST No'},{k:'pan',l:'PAN No'},{k:'aadhar',l:'Aadhaar No'},{k:'contact',l:'Contact'},{k:'phone',l:'Phone'},{k:'email',l:'Email'},{k:'address',l:'Address'},{k:'exp',l:'Experience'},{k:'speciality',l:'Speciality'},{k:'workers',l:'Workers'},{k:'turnover',l:'Turnover'}].concat(kycCols),
    labour:  [{k:'labId',l:'Labour ID'},{k:'name',l:'Name'},{k:'skill',l:'Skill'},{k:'type',l:'Type'},{k:'phone',l:'Phone'},{k:'address',l:'Address'},{k:'aadhar',l:'Aadhar No'},{k:'pan',l:'PAN No'},{k:'dailyRate',l:'Daily Rate'},{k:'source',l:'Source'},{k:'bloodGroup',l:'Blood Group'},{k:'joined',l:'Joined'}].concat(kycCols),
    user:    [{k:'empId',l:'Emp ID'},{k:'name',l:'Name'},{k:'role',l:'Role'},{k:'dept',l:'Department'},{k:'phone',l:'Phone'},{k:'email',l:'Email'},{k:'status',l:'Status'}]
  };
  var fields=labels[type]||[];
  var rows=fields.map(function(f){
    var v=item[f.k];
    if(v===undefined||v===null||v==='') return '';
    return '<div style="display:flex;padding:8px 0;border-bottom:1px solid var(--border);">'+
      '<div style="font-size:10px;color:var(--text3);font-weight:700;width:110px;flex-shrink:0;">'+f.l+'</div>'+
      '<div style="font-size:12px;font-weight:700;flex:1;word-break:break-word;">'+v+'</div></div>';
  }).join('');
  // Uploaded KYC documents (Aadhaar/PAN/education) aren't plain text, so
  // they don't fit the label/value rows above — shown as tappable links
  // instead, same idea as the Employee view sheet's "Uploaded Documents".
  function kycDocLink(url,label){
    if(!url) return '';
    return '<a href="'+url+'" target="_blank" style="display:inline-flex;align-items:center;gap:6px;background:#E3F2FD;color:#1565C0;border-radius:8px;padding:6px 12px;margin:0 6px 6px 0;font-size:12px;font-weight:700;text-decoration:none;">&#128196; '+label+'</a>';
  }
  var docsHtml=(item.aadharDocUrl||item.panDocUrl||item.eduDocUrl)?
    '<div style="padding:10px 14px 0;"><div style="font-size:10px;color:var(--text3);font-weight:700;margin-bottom:6px;">KYC DOCUMENTS</div>'+
      kycDocLink(item.aadharDocUrl,'Aadhaar')+kycDocLink(item.panDocUrl,'PAN')+kycDocLink(item.eduDocUrl,'Education')+
    '</div>':'';
  var safeId=id.replace(/'/g,'');
  var safeName=(item.name||'').replace(/'/g,'');
  document.getElementById('det-title').textContent=item.name;
  document.getElementById('det-body').innerHTML='<div style="padding:10px 14px;">'+rows+'</div>'+docsHtml;
  document.getElementById('det-foot').innerHTML=
    '<button class="btn btn-outline" onclick="closeSheet(\'ov-det\',\'sh-det\')">Close</button> '+
    '<button class="btn" style="background:var(--bg);color:#1565C0;font-weight:800;" onclick="openEditForm(\''+type+'\',\''+safeId+'\')">✎ Edit</button> '+
    '<button class="btn" style="background:var(--bg);color:#C62828;font-weight:800;" onclick="confirmDelete(\''+type+'\',\''+safeId+'\',\''+safeName+'\')">&times; Delete</button>';
  openSheet('ov-det','sh-det');
}

function switchPage(p){
  currentPage=p;
  ['vendors','materials','subcontractors','labour','settings'].forEach(function(t){
    var pg=document.getElementById('pg-'+t); var nv=document.getElementById('nav-'+t);
    if(pg)pg.classList.toggle('on',t===p);
    if(nv)nv.classList.toggle('on',t===p);
  });
}

function updateAllStats(){
  function setEl(id,val){var el=document.getElementById(id);if(el)el.textContent=val;}
  setEl('stat-v-total',VENDORS.length);
  setEl('stat-m-total',MATERIALS.length);
  setEl('stat-sc-total',SUBCONTRACTORS.length);
  setEl('stat-lab-total',LABOURERS.length);
  setEl('stat-emp-total',USERS.length);
  setEl('stat-emp-active',USERS.filter(function(u){return u.status==='active';}).length);
  setEl('stat-emp-pending',USERS.filter(function(u){return u.status==='pending';}).length);
  setEl('dk-workers',USERS.filter(function(u){return u.status==='active';}).length||'—');
}

function rebuildPills(type,containerId,activeColor,filterFn){
  var cats=(CAT_DATA[type]||[]).filter(function(c){return c.active;});
  var el=document.getElementById(containerId); if(!el)return;
  el.innerHTML='<div class="pill on" style="background:'+activeColor+';border-color:'+activeColor+';color:white" onclick="'+filterFn.name+'(\'all\',this)">All</div>'+
    cats.map(function(c){
      return '<div class="pill" onclick="'+filterFn.name+'(\''+catKey(c.name)+'\',this)">'+c.icon+' '+c.name+'</div>';
    }).join('');
}

function renderCatSection(type,containerId){
  var cats=CAT_DATA[type]||[]; var el=document.getElementById(containerId); if(!el)return;
  if(type==='overheadhead'&&!cats.length){ el.innerHTML=ohpEmptyHtml(); return; }
  el.innerHTML=cats.map(function(c,i){
    return '<div style="display:flex;align-items:center;gap:12px;padding:11px 14px;border-bottom:1px solid var(--border);">' +
      '<div style="width:38px;height:38px;border-radius:10px;background:'+c.color+'20;border:1px solid '+c.color+'40;display:flex;align-items:center;justify-content:center;font-size:16px;flex-shrink:0;">'+c.icon+'</div>' +
      '<div style="flex:1;min-width:0;"><div style="font-size:13px;font-weight:800;">'+c.name+'</div><div style="font-size:11px;color:var(--text3);">'+(type==='overheadhead'?ohpHeadDesc(c,i):type==='partytype'&&typeof partyDescText==='function'?partyDescText(c.desc):(type==='pdfsign'&&typeof pdfSignDescText==='function'?pdfSignDescText(c.desc):c.desc))+'</div></div>' +
      (c.builtin?'<span style="font-size:10px;font-weight:800;color:var(--text3);background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:3px 8px;">Built-in</span>':
      '<div onclick="toggleCat(\''+type+'\','+i+')" style="width:40px;flex-shrink:0;height:22px;border-radius:11px;background:'+(c.active?'var(--green)':'#CBD5E1')+';position:relative;cursor:pointer;">' +
        '<div style="position:absolute;top:3px;left:'+(c.active?'21':'3')+'px;width:16px;height:16px;border-radius:50%;background:white;transition:left .2s;box-shadow:0 1px 4px rgba(0,0,0,.2);"></div>' +
      '</div>' +
      '<button onclick="deleteCat(\''+type+'\','+i+')" style="background:none;border:none;color:#C62828;cursor:pointer;font-size:18px;padding:0 2px;" title="Delete">&#215;</button>')+
    '</div>';
  }).join('');
}

async function deleteCat(type,i){
  var cat=CAT_DATA[type][i];
  if(cat&&cat.builtin){ toast('"'+cat.name+'" is a built-in item and cannot be deleted','warning'); return; }
  if(type==='role' && String(cat.name||'').trim().toLowerCase()==='admin'){ toast('The Admin role is required and cannot be deleted','warning'); return; }
  if(typeof catDeleteBlocked==='function' && await catDeleteBlocked(type,cat)) return;
  if(!confirm('Delete category "'+cat.name+'"?')) return;
  CAT_DATA[type].splice(i,1);
  renderCatSection(type,catSectionMap[type]);
  var pillMap={vendor:'vendor-cat-pills',material:'mat-cat-pills',sc:'sc-cat-pills',labour:'lab-cat-pills'};
  var fnMap={vendor:filterVendors,material:filterMaterials,sc:filterSC,labour:filterLabour};
  var colorMap={vendor:'var(--teal)',material:'var(--green)',sc:'var(--purple)',labour:'#E65100'};
  if(pillMap[type]) rebuildPills(type,pillMap[type],colorMap[type],fnMap[type]);
  toast(cat.name+' removed','success');
  if(cat.id&&!cat.id.startsWith(type+'-new')){
    sbDelete('categories',cat.id).then(function(){ if(type==='partytype' && typeof partyTypesLoad==='function') partyTypesLoad(true); if(type==='pdfsign' && typeof pdfSignLoad==='function') pdfSignLoad(true); }).catch(function(){});
  }
}

function toggleCat(type,i){
  if(CAT_DATA[type][i]&&CAT_DATA[type][i].builtin){ toast('Built-in items cannot be disabled','warning'); return; }
  CAT_DATA[type][i].active=!CAT_DATA[type][i].active;
  if(type!=='pdfsign'&&type!=='partytype'){   // these two save themselves below
    var _t=CAT_DATA[type][i];
    sbFetch('categories',{select:'id',filter:'type=eq.'+encodeURIComponent(type)+'&name=eq.'+encodeURIComponent(_t.name)}).then(function(r){
      if(!r||!r[0]) throw new Error('not found');
      return Promise.all(r.map(function(x){ return sbUpdate('categories',x.id,{active:_t.active}); }));
    }).catch(function(e){ _t.active=!_t.active; renderCatSection(type,catSectionMap[type]); toast('Could not save: '+e.message,'error'); });
  }
  if(type==='pdfsign'){ var _p=CAT_DATA[type][i]; if(_p.id&&String(_p.id).indexOf('pdfsign-')!==0) sbUpdate('categories',_p.id,{active:_p.active}).then(function(){ return pdfSignLoad(true); }).catch(function(e){console.error(e);}); }
  if(type==='partytype'){ try{ var _c=CAT_DATA[type][i]; sbFetch('categories',{select:'id',filter:'type=eq.partytype&name=eq.'+encodeURIComponent(_c.name)}).then(function(r){ if(r&&r[0]) return sbUpdate('categories',r[0].id,{active:_c.active}); }).then(function(){ return partyTypesLoad(true); }); }catch(e){} }
  renderCatSection(type,catSectionMap[type]);
  var pillMap={vendor:'vendor-cat-pills',material:'mat-cat-pills',sc:'sc-cat-pills',labour:'lab-cat-pills'};
  var fnMap={vendor:filterVendors,material:filterMaterials,sc:filterSC,labour:filterLabour};
  var colorMap={vendor:'var(--teal)',material:'var(--green)',sc:'var(--purple)',labour:'#E65100'};
  if(pillMap[type]) rebuildPills(type,pillMap[type],colorMap[type],fnMap[type]);
  toast(CAT_DATA[type][i].name+' '+(CAT_DATA[type][i].active?'enabled':'disabled'),'success');
}

function addCategory(type){
  if(type==='overheadhead'){ return catOpenQuickEdit(type); }
  if(type==='partytype'){ return partyTypeAddOpen(); }
  if(type==='pdfsign'){ return pdfSignAddOpen(); }
  document.getElementById('add-title').textContent='Add Category';
  document.getElementById('add-body').innerHTML=
    '<label class="flbl">Category Name *</label><input class="finp" id="new-cat-name" placeholder="e.g. Precast Concrete">'+
    '<label class="flbl">Icon (Emoji)</label><input class="finp" id="new-cat-icon" placeholder="e.g. 🏗️">'+
    '<label class="flbl">Description</label><input class="finp" id="new-cat-desc" placeholder="Brief description">';
  document.getElementById('add-foot').innerHTML=
    '<button class="btn btn-outline" onclick="closeSheet(\'ov-add\',\'sh-add\')">Cancel</button>'+
    '<button class="btn btn-navy" onclick="saveNewCat(\''+type+'\')">+ Add</button>';
  openSheet('ov-add','sh-add');
}

async function saveNewCat(type){
  var n=(document.getElementById('new-cat-name')||{value:''}).value.trim();
  if(!n){toast('Please enter a category name','warning');return;}
  if((CAT_DATA[type]||[]).some(function(c){return catKey(c.name)===catKey(n);})){
    toast('"'+n+'" already exists','warning'); return;
  }
  var icon=(document.getElementById('new-cat-icon')||{value:''}).value.trim()||'📦';
  var desc=(document.getElementById('new-cat-desc')||{value:''}).value.trim()||'';
  var newCat={id:type+'-new-'+Date.now(),icon:icon,name:n,desc:desc,color:'#37474F',count:0,active:true};
  CAT_DATA[type].push(newCat);
  renderCatSection(type,catSectionMap[type]);
  var pillMap={vendor:'vendor-cat-pills',material:'mat-cat-pills',sc:'sc-cat-pills',labour:'lab-cat-pills'};
  var fnMap={vendor:filterVendors,material:filterMaterials,sc:filterSC,labour:filterLabour};
  var colorMap={vendor:'var(--teal)',material:'var(--green)',sc:'var(--purple)',labour:'#E65100'};
  if(pillMap[type]) rebuildPills(type,pillMap[type],colorMap[type],fnMap[type]);
  closeSheet('ov-add','sh-add');
  toast(n+' added!','success');
  try{var _r=await sbInsert('categories',{type:type,name:n,icon:icon,description:desc,color:'#37474F',active:true});if(_r&&_r[0]) newCat.id=_r[0].id;}catch(e){console.warn(e);}
}

async function loadCategories(){
  try{
    var data=await sbFetch('categories',{select:'*',order:'created_at.asc'});
    if(!data||!data.length)return;
    // Derived from catSectionMap rather than a second hardcoded list — the
    // two had already drifted, so a new type saved to the database but was
    // dropped on reload.
    Object.keys(catSectionMap).forEach(function(type){
      var dbCats=data.filter(function(c){return c.type===type;});
      if(dbCats.length){
        CAT_DATA[type]=dbCats.map(function(c){
          return {id:c.id,icon:c.icon||'📦',name:c.name,desc:c.description||'',color:c.color||'#37474F',count:0,active:c.active};
        });
      }
    });
    CAT_DATA.uom=uomMerge(CAT_DATA.uom);
    CAT_DATA.resource=rescatMerge(CAT_DATA.resource);
    CAT_DATA.leave=leaveMerge(CAT_DATA.leave);
    Object.keys(catSectionMap).forEach(function(type){renderCatSection(type,catSectionMap[type]);});
    rebuildPills('vendor',  'vendor-cat-pills','var(--teal)',  filterVendors);
    rebuildPills('material','mat-cat-pills',   'var(--green)', filterMaterials);
    rebuildPills('sc',      'sc-cat-pills',    'var(--purple)',filterSC);
    rebuildPills('labour',  'lab-cat-pills',   '#E65100',      filterLabour);
  }catch(e){console.error('loadCategories:',e);}
}

function catOptions(type){
  // Ends with an "Add / Edit list" entry so a missing option can be added
  // from inside any form (handled by the document-level listener below).
  var opts=(CAT_DATA[type]||[]).filter(function(c){return c.active;}).map(function(c){
    return '<option value="'+c.name+'">'+c.icon+' '+c.name+'</option>';
  }).join('');
  // With an empty list the browser would preselect "Add / Edit list" and save it as the value
  return (opts||'<option value="">— Select —</option>') +
  '<option disabled>──────────</option>' +
  '<option value="__cat_edit__" data-type="'+type+'">\u270e Add / Edit list\u2026</option>';
}

// One listener serves every dropdown that carries the Add / Edit entry, so it
// no longer has to be wired onto each select by hand. Dropdowns that are
// already wired restore their own value first, so this never double-fires.
document.addEventListener('change',function(ev){
  var el=ev.target;
  if(!el||el.tagName!=='SELECT') return;
  if(el.value==='__cat_edit__'){
    var opt=el.options[el.selectedIndex];
    var type=opt&&opt.getAttribute('data-type');
    if(!type) return;                       // wired dropdown without data-type: its own handler deals with it
    el.value=el.dataset.prevValue||'';
    if(!el.id) el.id='cat-sel-'+Date.now();
    catOpenQuickEdit(type, el.id);
  } else if(el.dataset){
    el.dataset.prevValue=el.value;
  }
});

// ── "+ Add new material" in the material dropdowns (vendor material rates) ──
var MAT_ADD_OPT='<option disabled>──────────</option><option value="__new_material__">+ Add new material…</option>';
var MAT_QA_ROW=-1;
document.addEventListener('change',function(ev){
  var el=ev.target;
  if(!el||el.tagName!=='SELECT'||el.value!=='__new_material__') return;
  var m=/vendorMatRates\[(\d+)\]/.exec(el.getAttribute('onchange')||'');
  MAT_QA_ROW=m?parseInt(m[1],10):-1;
  matQuickAddOpen();
});
function matQuickAddOpen(){
  var old=document.getElementById('mat-qa-ov'); if(old) old.remove();
  var ov=document.createElement('div');
  ov.id='mat-qa-ov';
  ov.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:100000;display:flex;align-items:center;justify-content:center;padding:16px;';
  ov.innerHTML=
    '<div style="background:var(--card-bg);border-radius:16px;width:100%;max-width:400px;padding:18px;box-shadow:0 10px 40px rgba(0,0,0,.3);max-height:90vh;overflow:auto;">'+
      '<div style="font-size:15px;font-weight:800;color:var(--text);margin-bottom:12px;">Add New Material</div>'+
      '<label class="flbl">Material Name *</label><input id="mqa-name" class="finp" placeholder="e.g. Cement OPC 53">'+
      '<label class="flbl">Category</label><select id="mqa-cat" class="fsel" onchange="if(!catSelectChanged(this,\'material\'))catRememberValue(this);"><option value="">— Select —</option>'+catOptions('material')+'</select>'+
      '<label class="flbl">Unit of Measure</label><select id="mqa-uom" class="fsel" onchange="if(!catSelectChanged(this,\'uom\'))catRememberValue(this);"><option value="">— Select —</option>'+catOptions('uom')+'</select>'+
      '<label class="flbl">Specification (optional)</label><input id="mqa-spec" class="finp">'+
      '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px;">'+
        '<button class="btn btn-outline" onclick="matQuickAddClose(false)">Cancel</button>'+
        '<button id="mqa-save" class="btn btn-navy" onclick="matQuickAddSave()">Save Material</button>'+
      '</div>'+
    '</div>';
  document.body.appendChild(ov);
  setTimeout(function(){var n=document.getElementById('mqa-name'); if(n) n.focus();},50);
}
function matQuickAddClose(saved){
  var o=document.getElementById('mat-qa-ov'); if(o) o.remove();
  if(!saved && MAT_QA_ROW>-1 && typeof vendorMatRates!=='undefined' && vendorMatRates[MAT_QA_ROW]){
    vendorMatRates[MAT_QA_ROW].matId='';
    if(typeof renderMatRateRows==='function') renderMatRateRows();
  }
}
async function matQuickAddSave(){
  var name=((document.getElementById('mqa-name')||{}).value||'').trim();
  var cat=(document.getElementById('mqa-cat')||{}).value||'';
  var uom=(document.getElementById('mqa-uom')||{}).value||'';
  var spec=((document.getElementById('mqa-spec')||{}).value||'').trim()||null;
  if(cat==='__cat_edit__') cat=''; if(uom==='__cat_edit__') uom='';
  if(!name){toast('Material name is required','warning');return;}
  var btn=document.getElementById('mqa-save'); if(btn){btn.disabled=true;btn.textContent='Saving…';}
  try{
    var prefix=(cat||'MAT').replace(/[^a-zA-Z]/g,'').toUpperCase().slice(0,4)||'MAT';
    var res=await qaInsertWithCode('materials','mat_id','MAT-',3,function(matId,n){
      return {mat_id:matId,name:name,category:cat.toLowerCase(),code:prefix+'-'+String(n).padStart(4,'0'),unit:uom||null,uom:uom||null,spec:spec};
    });
    if(!(res&&res[0])) throw new Error('Nothing was saved');
    var mat=mapMaterial(res[0]);
    MATERIALS.unshift(mat);
    toast(name+' added','success');
    if(MAT_QA_ROW>-1 && typeof vendorMatRates!=='undefined' && vendorMatRates[MAT_QA_ROW]){
      vendorMatRates[MAT_QA_ROW].matId=mat.id;
      if(typeof renderMatRateRows==='function') renderMatRateRows();
    }
    matQuickAddClose(true);
  }catch(e){
    console.error('matQuickAddSave',e);
    toast('Could not save material: '+(e.message||e),'error');
    if(btn){btn.disabled=false;btn.textContent='Save Material';}
  }
}

async function deleteRecord(type,id){
  var arrays={vendor:VENDORS,material:MATERIALS,sc:SUBCONTRACTORS,user:USERS};
  var tables={vendor:'vendors',material:'materials',sc:'subcontractors',user:'employees'};
  var arr=arrays[type]; if(!arr)return;
  var idx=arr.findIndex(function(x){return x.id===id;});
  if(idx===-1)return;
  var name=arr[idx].name;
  if(typeof regDeleteBlocked==='function' && await regDeleteBlocked(type,arr[idx])) return;
  _deletedIds[id]=true; arr.splice(idx,1);
  closeSheet('ov-det','sh-det');
  var renders={vendor:renderVendors,material:renderMaterials,sc:renderSC,user:renderUsers};
  if(renders[type])renders[type]();
  updateAllStats(); toast(name+' deleted','success');
  try{await sbDelete(tables[type],id);}catch(e){console.error(e);}
}

// Shared "KYC / DigiLocker" block appended to the Vendor, Subcontractor
// and Labour add/edit forms (kycDocBoxHtml/kycInstantVerifyHtml/
// kycStatusBlockHtml are defined once in index.html and reused here the
// same way uploadToCloudinary/safeN already are). includeAadhar=false
// for labour, which already has its own Aadhaar number input in its
// main field layout (next to Joined Date) — adding only what that type
// doesn't already have avoids a second #ef-aadhar in the same form.
function kycRegBlockHtml(type,item,panNameLabel,includeAadhar){
  return '<label class="flbl" style="margin-top:10px;">'+(panNameLabel||'Full Name (as per PAN)')+'</label>'+
    '<input id="ef-panname" class="finp" placeholder="Exactly as printed on the PAN card" value="'+(item?(item.nameAsPerPan||''):'')+'">'+
    (includeAadhar!==false?('<label class="flbl">Aadhaar Number'+(type!=='labour'?' (Authorized Signatory)':'')+'</label><input id="ef-aadhar" class="finp" value="'+(item?(item.aadhar||''):'')+'" placeholder="XXXX XXXX XXXX">'):'')+
    '<div class="g2">'+
      kycDocBoxHtml('ef-aadhardoc','Aadhaar (from DigiLocker)',item?item.aadharDocUrl:'')+
      kycDocBoxHtml('ef-pandoc','PAN Card (from DigiLocker)',item?item.panDocUrl:'')+
    '</div>'+
    kycDocBoxHtml('ef-edudoc','Education Certificate(s) — combine into one PDF',item?item.eduDocUrl:'')+
    (item?kycInstantVerifyHtml(type,item.id,item.kycStatus):'')+
    (item?kycStatusBlockHtml(type,item.id,{kyc_status:item.kycStatus,kyc_verified_by:item.kycVerifiedBy,kyc_verified_at:item.kycVerifiedAt,kyc_remarks:item.kycRemarks,kyc_digilocker_name:item.kycDigilockerName,kyc_digilocker_dob:item.kycDigilockerDob,kyc_photo_url:item.kycPhotoUrl}):'');
}

function openEditForm(type,id){
  var items={vendor:VENDORS,material:MATERIALS,sc:SUBCONTRACTORS,labour:LABOURERS};
  var item=id?(items[type]||[]).find(function(x){return x.id===id;}):null;
  var isEdit=!!item;
  var typeLabels={vendor:'Vendor',material:'Material',sc:'Subcontractor',labour:'Labour'};
  var title=(isEdit?'Edit ':'Add ')+(typeLabels[type]||type);
  var catOpts=catOptions(type==='sc'?'sc':type==='labour'?'labour':type);
  var body='';
  if(type==='vendor'){
    body=
      '<div class="g2">'+
        '<div><label class="flbl">Name *</label><input id="ef-name" class="finp" value="'+(item?item.name||'':'')+'" placeholder="Vendor company name"></div>'+
        '<div><label class="flbl">Category *</label><select id="ef-cat" class="fsel">'+catOpts+'</select></div>'+
      '</div>'+
      '<div class="g2">'+
        '<div><label class="flbl">GST Number</label><input id="ef-gst" class="finp" value="'+(item?item.gst||'':'')+'" placeholder="22AAAAA0000A1Z5"></div>'+
        '<div><label class="flbl">Status</label><select id="ef-status" class="fsel">'+
          ['active','approved','under-review','blacklisted'].map(function(s){return '<option value="'+s+'"'+(item&&item.status===s?' selected':'')+'>'+s+'</option>';}).join('')+
        '</select></div>'+
      '</div>'+
      '<label class="flbl">PAN Number</label><input id="ef-pan" class="finp" value="'+(item?item.pan||'':'')+'" placeholder="ABCDE1234F — used for TDS deduction" style="text-transform:uppercase;" maxlength="10" oninput="this.value=this.value.toUpperCase()">'+
      '<div class="g2">'+
        '<div><label class="flbl">Contact Person</label><input id="ef-contact" class="finp" value="'+(item?item.contact||'':'')+'" placeholder="Contact name"></div>'+
        '<div><label class="flbl">Phone *</label><input id="ef-phone" class="finp" value="'+(item?item.phone||'':'')+'" placeholder="+91 98765 43210"></div>'+
      '</div>'+
      '<div class="g2">'+
        '<div><label class="flbl">Email</label><input id="ef-email" class="finp" value="'+(item?item.email||'':'')+'" placeholder="vendor@email.com"></div>'+
        '<div><label class="flbl">Rating (1-5)</label><input id="ef-rating" class="finp" type="number" min="1" max="5" value="'+(item?item.rating||'':'')+'" placeholder="4"></div>'+
      '</div>'+
      '<label class="flbl">Address</label><textarea id="ef-address" class="finp" rows="2" placeholder="Full address">'+(item?item.address||'':'')+'</textarea>'+
      '<div class="g2">'+
        '<div><label class="flbl">Brands / Products</label><input id="ef-brands" class="finp" value="'+(item?item.brands||'':'')+'" placeholder="TMT, MS Plate..."></div>'+
        '<div><label class="flbl">Payment Terms</label><input id="ef-payterms" class="finp" value="'+(item?item.payTerms||'':'')+'" placeholder="30 days credit"></div>'+
      '</div>'+
      '<label class="flbl">Lead Time</label><input id="ef-leadtime" class="finp" value="'+(item?item.leadTime||'':'')+'" placeholder="7-10 days">'+
      kycRegBlockHtml('vendor',item,'Authorized Signatory\'s Name (as per PAN)');
  } else if(type==='material'){
    body=
      '<div class="g2">'+
        '<div><label class="flbl">Name *</label><input id="ef-name" class="finp" value="'+(item?item.name||'':'')+'" placeholder="Material name"></div>'+
        '<div><label class="flbl">Category *</label><select id="ef-cat" class="fsel">'+catOpts+'</select></div>'+
      '</div>'+
      '<div class="g2">'+
        '<div><label class="flbl">Material Code</label><input id="ef-code" class="finp" value="'+(item?item.code||'':'')+'" placeholder="STL-001"></div>'+
        '<div><label class="flbl">Unit of Measure</label><select id="ef-uom" class="fsel" onchange="if(!catSelectChanged(this,\'uom\'))catRememberValue(this);">'+catOptions('uom')+'</select></div>'+
      '</div>'+
      '<label class="flbl">Specification</label><textarea id="ef-spec" class="finp" rows="2" placeholder="Grade, size, standard...">'+(item?item.spec||'':'')+'</textarea>';
  } else if(type==='sc'){
    body=
      '<div class="g2">'+
        '<div><label class="flbl">Name *</label><input id="ef-name" class="finp" value="'+(item?item.name||'':'')+'" placeholder="Subcontractor name"></div>'+
        '<div><label class="flbl">Trade *</label><select id="ef-trade" class="fsel">'+catOpts+'</select></div>'+
      '</div>'+
      '<div class="g2">'+
        '<div><label class="flbl">GST Number</label><input id="ef-gst" class="finp" value="'+(item?item.gst||'':'')+'" placeholder="GST No"></div>'+
        '<div><label class="flbl">Phone *</label><input id="ef-phone" class="finp" value="'+(item?item.phone||'':'')+'" placeholder="+91..."></div>'+
      '</div>'+
      '<label class="flbl">PAN Number</label><input id="ef-pan" class="finp" value="'+(item?item.pan||'':'')+'" placeholder="ABCDE1234F — used for TDS deduction" style="text-transform:uppercase;" maxlength="10" oninput="this.value=this.value.toUpperCase()">'+
      '<div class="g2">'+
        '<div><label class="flbl">Contact Person</label><input id="ef-contact" class="finp" value="'+(item?item.contact||'':'')+'" placeholder="Name"></div>'+
        '<div><label class="flbl">Email</label><input id="ef-email" class="finp" value="'+(item?item.email||'':'')+'" placeholder="email@..."></div>'+
      '</div>'+
      '<div class="g2">'+
        '<div><label class="flbl">Experience</label><input id="ef-exp" class="finp" value="'+(item?item.exp||'':'')+'" placeholder="5 years"></div>'+
        '<div><label class="flbl">Workers Strength</label><input id="ef-workers" class="finp" type="number" value="'+(item?item.workers||'':'')+'" placeholder="50"></div>'+
      '</div>'+
      '<label class="flbl">Speciality / Work Types</label><input id="ef-spec" class="finp" value="'+(item?item.speciality||'':'')+'" placeholder="Earthwork, RCC, Masonry...">'+
      '<label class="flbl">Address</label><textarea id="ef-address" class="finp" rows="2">'+(item?item.address||'':'')+'</textarea>'+
      '<div class="g2">'+
        '<div><label class="flbl">PBG Available</label><select id="ef-pbg" class="fsel"><option value="true"'+(item&&item.pbgAvail?' selected':'')+'>Yes</option><option value="false"'+(item&&!item.pbgAvail?' selected':'')+'>No</option></select></div>'+
        '<div><label class="flbl">Status</label><select id="ef-status" class="fsel">'+['active','inactive'].map(function(s){return '<option value="'+s+'"'+(item&&item.status===s?' selected':'')+'>'+s+'</option>';}).join('')+'</select></div>'+
      '</div>'+
      kycRegBlockHtml('sc',item,'Authorized Signatory\'s Name (as per PAN)');
  } else if(type==='labour'){
    body=
      '<div class="g2">'+
        '<div><label class="flbl">Name *</label><input id="ef-name" class="finp" value="'+(item?item.name||'':'')+'" placeholder="Full name"></div>'+
        '<div><label class="flbl">Skill</label><select id="ef-skill" class="fsel">'+catOpts+'</select></div>'+
      '</div>'+
      '<div class="g2">'+
        '<div><label class="flbl">Type</label><select id="ef-type" class="fsel">'+['skilled','semi-skilled','unskilled'].map(function(t){return '<option value="'+t+'"'+(item&&item.type===t?' selected':'')+'>'+t+'</option>';}).join('')+'</select></div>'+
        '<div><label class="flbl">Phone</label><input id="ef-phone" class="finp" value="'+(item?item.phone||'':'')+'" placeholder="+91..."></div>'+
      '</div>'+
      '<div class="g2">'+
        '<div><label class="flbl">Daily Rate (₹)</label><input id="ef-rate" class="finp" type="number" value="'+(item?item.dailyRate||'':'')+'" placeholder="600"></div>'+
        '<div><label class="flbl">Blood Group</label><input id="ef-blood" class="finp" value="'+(item?item.bloodGroup||'':'')+'" placeholder="B+"></div>'+
      '</div>'+
      '<div class="g2">'+
        '<div><label class="flbl">Aadhar No</label><input id="ef-aadhar" class="finp" value="'+(item?item.aadhar||'':'')+'" placeholder="xxxx-xxxx-xxxx"></div>'+
        '<div><label class="flbl">Joined Date</label><input id="ef-joined" class="finp" type="date" value="'+(item?item.joined||'':'')+'"></div>'+
      '</div>'+
      '<label class="flbl">PAN Number</label><input id="ef-pan" class="finp" value="'+(item?item.pan||'':'')+'" placeholder="ABCDE1234F — for TDS, if applicable" style="text-transform:uppercase;" maxlength="10" oninput="this.value=this.value.toUpperCase()">'+
      '<label class="flbl">Address</label><textarea id="ef-address" class="finp" rows="2">'+(item?item.address||'':'')+'</textarea>'+
      kycRegBlockHtml('labour',item,'Full Name (as per PAN)',false);
  }
  setTimeout(function(){
    var sel=document.getElementById('ef-cat')||document.getElementById('ef-trade')||document.getElementById('ef-skill');
    if(sel&&item){
      var val=item.cat||item.trade||item.skill||'';
      if(val==='__cat_edit__') val='';
      var hit=false;
      Array.from(sel.options).forEach(function(o){if(o.value.toLowerCase()===val.toLowerCase()){o.selected=true;hit=true;}});
      // Keep a saved value that is no longer in the list, instead of replacing it on Update
      if(val&&!hit) sel.insertBefore(new Option(val,val,true,true),sel.firstChild);
    }
  },50);
  document.getElementById('add-title').textContent=title;
  document.getElementById('add-body').innerHTML=body;
  document.getElementById('add-foot').innerHTML=
    '<button class="btn btn-outline" onclick="closeSheet(\'ov-add\',\'sh-add\');">Cancel</button>'+
    '<button class="btn btn-navy" onclick="saveRegistryRecord(\''+type+'\',\''+( id||'')+'\')">&#128190; '+(isEdit?'Update':'Save')+'</button>';
  closeSheet('ov-det','sh-det');
  openSheet('ov-add','sh-add');
}

async function saveRegistryRecord(type,id){
  var gv2=function(i){var el=document.getElementById(i);var v=el?el.value.trim():null;return v==='__cat_edit__'?'':v;};
  var name=gv2('ef-name');
  if(!name){toast('Name is required','warning');return;}
  var data={};
  // PAN is used to attribute TDS withheld from this party's bills to the
  // right deductee (Accounts → TDS, and the TDS challan/26Q return), so it's
  // captured on vendors, subcontractors and labour alike.
  var pan=gv2('ef-pan'); if(pan) pan=pan.toUpperCase();
  var hasKyc = (type==='vendor'||type==='sc'||type==='labour');
  if(type==='vendor'){
    data={name:name,category:gv2('ef-cat')||null,gst:gv2('ef-gst')||null,pan:pan||null,aadhar:gv2('ef-aadhar')||null,status:gv2('ef-status')||'active',
      contact_person:gv2('ef-contact')||null,phone:gv2('ef-phone')||null,email:gv2('ef-email')||null,
      address:gv2('ef-address')||null,brands:gv2('ef-brands')||null,pay_terms:gv2('ef-payterms')||null,
      lead_time:gv2('ef-leadtime')||null,rating:parseFloat(gv2('ef-rating'))||0};
  } else if(type==='material'){
    data={name:name,category:gv2('ef-cat')||null,code:gv2('ef-code')||null,uom:gv2('ef-uom')||null,spec:gv2('ef-spec')||null};
  } else if(type==='sc'){
    data={name:name,trade:gv2('ef-trade')||null,gst:gv2('ef-gst')||null,pan:pan||null,aadhar:gv2('ef-aadhar')||null,phone:gv2('ef-phone')||null,
      contact_person:gv2('ef-contact')||null,email:gv2('ef-email')||null,address:gv2('ef-address')||null,
      experience:gv2('ef-exp')||null,workers:parseInt(gv2('ef-workers'))||0,speciality:gv2('ef-spec')||null,
      pbg_available:gv2('ef-pbg')==='true',status:gv2('ef-status')||'active'};
  } else if(type==='labour'){
    data={name:name,skill:gv2('ef-skill')||null,type:gv2('ef-type')||'unskilled',phone:gv2('ef-phone')||null,pan:pan||null,
      daily_rate:parseFloat(gv2('ef-rate'))||0,blood_group:gv2('ef-blood')||null,
      aadhar:gv2('ef-aadhar')||null,joined:gv2('ef-joined')||null,address:gv2('ef-address')||null};
  }
  if(hasKyc) data.name_as_per_pan=gv2('ef-panname')||null;
  var tables={vendor:'vendors',material:'materials',sc:'subcontractors',labour:'labourers'};
  var maps={vendor:mapVendor,material:mapMaterial,sc:mapSC,labour:mapLabour};
  var arrs={vendor:VENDORS,material:MATERIALS,sc:SUBCONTRACTORS,labour:LABOURERS};
  try{
    if(hasKyc){
      toast('Uploading documents...','info');
      var aadharFile=document.getElementById('ef-aadhardoc')&&document.getElementById('ef-aadhardoc').files[0];
      var panFile=document.getElementById('ef-pandoc')&&document.getElementById('ef-pandoc').files[0];
      var eduFile=document.getElementById('ef-edudoc')&&document.getElementById('ef-edudoc').files[0];
      if(aadharFile) data.aadhar_doc_url=await uploadToCloudinary(aadharFile,'kyc','ef-aadhardoc');
      if(panFile) data.pan_doc_url=await uploadToCloudinary(panFile,'kyc','ef-pandoc');
      if(eduFile) data.education_doc_url=await uploadToCloudinary(eduFile,'kyc','ef-edudoc');
      toast('Saving...','info');
    }
    if(id){
      await sbUpdate(tables[type],id,data);
      var arr=arrs[type];
      var idx=arr.findIndex(function(x){return x.id===id;});
      // Start from the PREVIOUS mapped item's raw-shaped fields (not just
      // the id columns) so anything not part of this submission — doc
      // URLs that weren't re-uploaded, the KYC review fields a verifier
      // set separately via kycMarkStatus — survives the re-map instead
      // of reverting to blank until the next full reload.
      if(idx>-1){
        var prev=arr[idx];
        var base={id:id,vendor_id:prev.vendorId,mat_id:prev.matId,sc_id:prev.scId,lab_id:prev.labId,
          aadhar_doc_url:prev.aadharDocUrl,pan_doc_url:prev.panDocUrl,education_doc_url:prev.eduDocUrl,
          kyc_status:prev.kycStatus,kyc_verified_by:prev.kycVerifiedBy,kyc_verified_at:prev.kycVerifiedAt,kyc_remarks:prev.kycRemarks,
          kyc_digilocker_name:prev.kycDigilockerName,kyc_digilocker_dob:prev.kycDigilockerDob,kyc_photo_url:prev.kycPhotoUrl};
        arr[idx]=maps[type](Object.assign(base,data));
      }
      toast(name+' updated','success');
    } else {
      var prefix={vendor:'VND',material:'MAT',sc:'SUB',labour:'LAB'};
      var arr=arrs[type];
      var newId=prefix[type]+'-'+String(arr.length+1).padStart(3,'0');
      var idField={vendor:'vendor_id',material:'mat_id',sc:'sc_id',labour:'lab_id'};
      data[idField[type]]=newId;
      var res=await sbInsert(tables[type],data);
      if(res&&res[0]) arr.push(maps[type](res[0]));
      toast(name+' added','success');
    }
    closeSheet('ov-add','sh-add');
    var renders={vendor:renderVendors,material:renderMaterials,sc:renderSC,labour:renderLabour};
    if(renders[type]) renders[type]();
    updateAllStats();
  }catch(e){toast('Error: '+e.message,'error');console.error(e);}
}

function confirmDelete(type,id,name){
  document.getElementById('det-body').innerHTML='<div style="text-align:center;padding:24px;"><div style="font-size:48px;margin-bottom:12px;">\u26a0\ufe0f</div><div style="font-size:16px;font-weight:800;margin-bottom:8px;">Delete?</div><div style="font-size:13px;color:var(--text2);">Delete <strong>'+name+'</strong>? This cannot be undone.</div></div>';
  document.getElementById('det-foot').innerHTML='<button class="btn btn-outline" onclick="closeSheet(\'ov-det\',\'sh-det\')">Cancel</button><button class="btn btn-red" onclick="deleteRecord(\''+type+'\',\''+id+'\')">&#128465; Delete</button>';
}

async function saveVendor(){toast('Save vendor — implement in registry.js','info');}
async function saveMaterial(){toast('Save material — implement in registry.js','info');}
async function saveSC(){toast('Save SC — implement in registry.js','info');}
async function saveUser(){toast('Save user — implement in registry.js','info');}
async function saveLabour(editId){toast('Save labour — implement in registry.js','info');}

// ───────────────────────────────────────────────────────────────────
// Date fields always read dd/mm/yyyy. The browser draws <input type="date"> in the
// phone/computer's own region format (mm/dd/yyyy on a US-style device) and a web page
// cannot change that, so the native text is hidden and a dd/mm/yyyy label is painted over it.
// Tapping still opens the normal date picker and the stored value is unchanged (yyyy-mm-dd).
// ───────────────────────────────────────────────────────────────────
(function(){
  var ua=navigator.userAgent||'';
  if(/Firefox|iPhone|iPad|iPod/.test(ua)) return;           // those draw date fields differently; leave native
  var css=document.createElement('style');
  css.textContent='input.dt-fmt::-webkit-datetime-edit,input.dt-fmt::-webkit-datetime-edit-fields-wrapper,'+
    'input.dt-fmt::-webkit-datetime-edit-day-field,input.dt-fmt::-webkit-datetime-edit-month-field,'+
    'input.dt-fmt::-webkit-datetime-edit-year-field,input.dt-fmt::-webkit-datetime-edit-text{color:transparent !important;}';
  document.head.appendChild(css);

  function esc(t){ return String(t).replace(/&/g,'&amp;').replace(/</g,'&lt;'); }
  function paint(el){
    if(!el||el.tagName!=='INPUT'||el.type!=='date') return;
    if(!el.classList.contains('dt-fmt')) el.classList.add('dt-fmt');
    var v=el.value, m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(v||'');
    var txt=m?(m[3]+'/'+m[2]+'/'+m[1]):'dd/mm/yyyy';
    var cs=getComputedStyle(el);
    var fs=parseFloat(cs.fontSize)||14;
    var col=m?cs.color:'rgba(128,128,128,.75)';
    var w=Math.ceil(txt.length*fs*0.62)+4, h=Math.ceil(fs*1.5);
    var svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'">'+
      '<text x="0" y="'+Math.round(h*0.74)+'" font-family="Nunito,Arial,sans-serif" font-size="'+fs+'" font-weight="'+(cs.fontWeight||'400')+'" fill="'+col+'">'+esc(txt)+'</text></svg>';
    el.style.backgroundImage='url("data:image/svg+xml;utf8,'+encodeURIComponent(svg)+'")';
    el.style.backgroundRepeat='no-repeat';
    el.style.backgroundSize=w+'px '+h+'px';
    el.style.backgroundPosition=(parseFloat(cs.paddingLeft)||0)+'px center';
  }
  function paintAll(root){ [].slice.call((root||document).querySelectorAll('input[type="date"]')).forEach(paint); }
  // programmatic .value = ... does not fire events, so hook the setter
  try{
    var d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');
    Object.defineProperty(HTMLInputElement.prototype,'value',{
      get:function(){ return d.get.call(this); },
      set:function(x){ d.set.call(this,x); if(this.type==='date') paint(this); },
      configurable:true
    });
  }catch(e){}
  document.addEventListener('input',function(e){ if(e.target&&e.target.type==='date') paint(e.target); },true);
  document.addEventListener('change',function(e){ if(e.target&&e.target.type==='date') paint(e.target); },true);
  var pend=false;
  function schedule(){ if(pend) return; pend=true; requestAnimationFrame(function(){ pend=false; paintAll(); }); }
  function start(){
    paintAll();
    new MutationObserver(schedule).observe(document.body,{childList:true,subtree:true});
    new MutationObserver(function(){ paintAll(); }).observe(document.body,{attributes:true,attributeFilter:['class']});   // dark/light switch
  }
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',start); else start();
})();

// Registry lists (units, roles, expense heads...) are needed by forms all over the app, not only
// the registry screen, so load them once after login instead of waiting for that screen to open.
(function(){
  var tries=0, t=setInterval(function(){
    tries++;
    if(typeof currentUser!=='undefined' && currentUser && typeof sbFetch==='function' && typeof loadCategories==='function'){
      clearInterval(t);
      loadCategories().catch(function(){});
    } else if(tries>60) clearInterval(t);
  },2000);
})();

// ───────────────────────────────────────────────────────────────────
// Pop-up windows (add party / material / party type / PDF signature / Add-Edit list) on a phone:
// when the keyboard opens the page does not shrink, so a centred window had its Save button
// hidden behind the keyboard. Fit each such window to the part of the screen that is actually
// visible, keep it scrollable, and do not pop the keyboard up on its own on touch screens.
// ───────────────────────────────────────────────────────────────────
(function(){
  var IDS={'party-qa-ov':1,'mat-qa-ov':1,'ptype-add-ov':1,'pdfsign-add-ov':1,'cat-quick-ov':1};
  function fit(ov){
    var vv=window.visualViewport;
    var h=vv?vv.height:window.innerHeight, top=vv?vv.offsetTop:0, left=vv?vv.offsetLeft:0, w=vv?vv.width:window.innerWidth;
    ov.style.top=top+'px'; ov.style.left=left+'px'; ov.style.right='auto'; ov.style.bottom='auto';
    ov.style.width=w+'px'; ov.style.height=h+'px'; ov.style.boxSizing='border-box';
    var card=ov.firstElementChild;
    if(card){ card.style.maxHeight=Math.max(200,h-24)+'px'; card.style.overflowY='auto'; card.style.webkitOverflowScrolling='touch'; }
  }
  function attach(ov){
    if(ov.__fit) return; ov.__fit=true;
    fit(ov);
    var vv=window.visualViewport;
    var on=function(){ if(!document.body.contains(ov)){ if(vv){ vv.removeEventListener('resize',on); vv.removeEventListener('scroll',on);} return; } fit(ov); };
    if(vv){ vv.addEventListener('resize',on); vv.addEventListener('scroll',on); }
    window.addEventListener('resize',on);
    // On a touch screen the keyboard would cover half the window the moment it opens; let the person tap a field instead
    try{
      if(window.matchMedia&&matchMedia('(pointer:coarse)').matches){
        var ae=document.activeElement; setTimeout(function(){ if(ae&&ae!==document.body&&ov.contains(document.activeElement)&&document.activeElement.blur) document.activeElement.blur(); },120);
      }
    }catch(e){}
  }
  new MutationObserver(function(muts){
    muts.forEach(function(m){ [].slice.call(m.addedNodes).forEach(function(n){ if(n.nodeType===1&&IDS[n.id]) attach(n); }); });
  }).observe(document.documentElement,{childList:true,subtree:true});
})();
