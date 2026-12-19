const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {chromium}=require(process.env.DESK_PLAYWRIGHT_MODULE || 'playwright');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const cwd=path.resolve(__dirname,'..'), w=process.env.DESK_SCREENSHOTS || path.join(cwd,'test-results','platform');
fs.mkdirSync(w,{recursive:true});
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'platform-live-'));
const bind='127.0.0.1:'+(process.env.DESK_TEST_PORT || '18604');
const origin='http://'+bind, password='only-local-test-platform';
(async()=>{
 const srv=spawn(cwd+'/target/debug/release-gate',[],{cwd,env:{...process.env,DESK_MCP_TOKEN:'',DESK_BIND:bind,DESK_ORIGIN:origin,DESK_ADMIN_PASSWORD:password,DESK_DB:tmp+'/db.sqlite'}});
 let browser;
 try{
  let ok=false;for(let i=0;i<45;i++){try{ok=(await fetch(origin+'/healthz')).ok;if(ok)break}catch{} await new Promise(r=>setTimeout(r,100));}
  assert.ok(ok);
  browser=await chromium.launch({executablePath:process.env.DESK_CHROMIUM_BINARY,headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  for (const suffix of ['/queue','/evidence','/rules']){
    await page.goto(origin+suffix); await page.getByRole('heading',{name:'评审工作区'}).waitFor();
    assert.equal(await page.getByRole('link',{name:'测试证据',exact:true}).isVisible(),false);
  }
  await page.goto(origin+'/releases');await page.getByRole('heading',{name:'发版记录'}).waitFor();
  await page.goto(origin);
  await page.getByRole('button',{name:'账号登录'}).waitFor();
  assert.equal(await page.title(),'版本总览 · ReleaseGate');
  assert.equal(await page.locator('.brand').innerText().then(t=>t.split(/\s+/)[0]),'ReleaseGate');
  assert.equal(await page.locator('#breadcrumbs span').first().innerText(),'ReleaseGate');
  await page.screenshot({path:w+'/评审平台-登录.png'});
  await page.getByRole('button',{name:'账号登录'}).click();
  await page.getByLabel('密码').fill('wrong-password');
  await page.getByRole('dialog').getByRole('button',{name:'登录'}).click();
  await page.getByRole('dialog').getByRole('alert').waitFor();

  await page.getByLabel('密码').fill(password);await page.getByRole('dialog').getByRole('button',{name:'登录'}).click();
  await page.getByRole('button',{name:'新建版本'}).click();
  await page.getByLabel('版本号').fill('v0.2.0-rc.1');
  await page.getByLabel('版本说明').fill('界面演示数据，不代表实际发版');
  await page.getByRole('dialog').getByRole('button',{name:'新建',exact:true}).click();
  await page.getByRole('heading',{name:'v0.2.0-rc.1'}).waitFor();
  async function action(v){const r=await page.request.post(origin+'/api/action',{data:v,headers:{'X-Desk-Request':'1'}});const x=await r.json();assert.ok(r.ok(),JSON.stringify(x));return x;}
  let d=await (await page.request.get(origin+'/api/desk')).json();const rid=d.releases[0].id;
  const rows=[
    ['OpenAgent','issues',349,'运行时隔离','核对双用户资源互不影响。'],
    ['OpenAgent','pull',359,'MinIO 部署健康检查','探测成功后，还需验证附件上传下载。'],
    ['OpenAgent.Chat','pull',3,'流式回复失败恢复','保留失败消息；刷新后不重发。'],
    ['OpenAgent.Chat','pull',4,'聊天契约与基础类型整理','移除冲突时恢复的旧字段。'],
  ];
  for (const [repo,kind,num,title,summary] of rows) await action({action:'add_item',release_id:rid,url:'https://github.com/philfanzhou/'+repo+'/'+kind+'/'+num,title,summary,lane:'pending'});
  const fixture=await browser.newPage({viewport:{width:640,height:360}});
  let files=[];
  for(const [which,label] of [['before','测试记录难以定位'],['after','已在原会话显示回执']]){
    await fixture.setContent('<body style="margin:0;background:#eff3f9;font:18px system-ui;color:#18263c"><main style="background:white;border:1px solid #bfd0e2;border-radius:10px;margin:28px;padding:23px"><small style="color:#455974">截图对比样例 · 非产品验收</small><h2>会话恢复</h2><div style="margin-top:22px;padding:16px;border:2px solid '+(which==='before'?'#a7454b':'#308162')+';border-radius:5px">'+label+'</div></main></body>');
    files.push({name:which+'-demo.png',mimeType:'image/png',buffer:await fixture.screenshot()});
  }
  await fixture.close();
  await page.reload();await page.getByText('MinIO 部署健康检查',{exact:true}).waitFor();
  await page.getByRole('link',{name:'进入评审'}).click();await page.getByRole('heading',{name:'变更评审'}).waitFor();
  await page.getByRole('searchbox',{name:'查找 PR 或 Issue'}).fill('#359');
  await page.getByRole('button',{name:'查找',exact:true}).click();
  assert.equal(await page.locator('.queue-row').count(),1);
  await page.getByRole('button',{name:'MinIO 部署健康检查',exact:true}).click();
  await page.getByRole('heading',{name:'MinIO 部署健康检查',exact:true,level:2}).waitFor();
  await page.getByText('探测成功后，还需验证附件上传下载。',{exact:true}).waitFor();
  await page.getByRole('combobox',{name:'筛选仓库'}).selectOption('chat');
  await page.getByText('没有符合条件的条目').waitFor();
  await page.getByRole('combobox',{name:'筛选仓库'}).selectOption('all');
  await page.getByRole('searchbox',{name:'查找 PR 或 Issue'}).fill('');
  await page.getByRole('button',{name:'查找',exact:true}).click();
  await page.getByRole('button',{name:'添加 PR 或 Issue'}).click();
  await page.getByLabel('GitHub 链接').fill('https://github.com/philfanzhou/OpenAgent.Chat/pull/9');
  await page.getByLabel('标题').fill('中断会话与回执');
  await page.locator('select[name=lane]').selectOption('included');
  await page.getByRole('dialog').getByRole('button',{name:'保存',exact:true}).click();
  await page.getByRole('button',{name:'中断会话与回执',exact:true}).waitFor();
  await page.locator('button[data-lane=pending]').click();
  await page.getByRole('button',{name:'编辑 Issue #349',exact:true}).click();
  await page.getByRole('dialog').getByText('关联 PR 与提交').click();
  await page.getByRole('group',{name:'修复此 Issue 的 PR'}).locator('label').filter({hasText:'PR #9'}).getByRole('checkbox').check();
  await page.getByRole('dialog').getByRole('button',{name:'保存',exact:true}).click();
  await page.getByRole('button',{name:'运行时隔离',exact:true}).click();
  const inspector=page.getByRole('complementary',{name:'条目详情'});
  await inspector.getByRole('heading',{name:'处理 PR'}).waitFor();
  assert.equal(await inspector.getByRole('link',{name:'PR #9'}).getAttribute('href'),'https://github.com/philfanzhou/OpenAgent.Chat/pull/9');
  await page.locator('button[data-lane=pending]').click();
  await page.getByRole('button',{name:'MinIO 部署健康检查',exact:true}).click();
  await page.screenshot({path:w+'/评审平台-变更评审.png'});
  await page.getByRole('link',{name:'测试证据',exact:true}).click();
  await page.getByRole('button',{name:'上传测试记录'}).click();
  await page.getByLabel('标题').fill('会话恢复 · 对比示例');
  await page.getByLabel('改前、改后和验证结果').fill('演示两张独立截图的对比与附件权限，不代表产品验收结论。');
  await page.locator('select[name=status]').selectOption('partial');
  await page.getByLabel('证据').setInputFiles([...files,{name:'smoke.md',mimeType:'text/markdown',buffer:Buffer.from('# 演示测试记录')}]);
  await page.getByRole('dialog').getByRole('button',{name:'上传',exact:true}).click();
  await page.getByLabel('改前改后对比').waitFor();
  await page.locator('.comparison img').last().evaluate(el=>el.decode());
  assert.equal(await page.locator('.comparison figure').count(),2);
  const ref=await page.getByRole('link',{name:'smoke.md'}).getAttribute('href');
  assert.equal((await fetch(origin+ref)).status,401);
  assert.equal(await (await page.request.get(origin+ref)).text(),'# 演示测试记录');
  await page.reload();await page.getByLabel('改前改后对比').waitFor();
  await page.screenshot({path:w+'/评审平台-测试证据.png'});
  await page.getByRole('link',{name:'版本总览',exact:true}).click();await page.getByRole('heading',{name:'v0.2.0-rc.1'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'批准当前批次'}).isEnabled(),false);
  await page.screenshot({path:w+'/评审平台-版本总览.png'});
  await page.locator('[data-lane=included]').click();
  assert.equal(await page.locator('.changes tbody tr').count(),1);
  await page.getByRole('button',{name:/补充整批/}).click();
  assert.equal(await page.locator('[name=scope]').inputValue(),'batch');
  await page.locator('[name=status]').selectOption('pass');
  assert.equal(await page.locator('[name=engine_sha]').evaluate(x=>x.required),true);
  await page.getByText('取消',{exact:true}).click();
  await page.locator('.issue-link').filter({hasText:'PR #9'}).click();
  await page.getByRole('heading',{level:2,name:'中断会话与回执'}).waitFor();
  await page.getByText('记录单项测试').click();
  assert.match(await page.locator('[name=item_id] option:checked').innerText(),/PR #9/);
  await page.locator('[name=scope]').selectOption('batch');
  assert.ok(await page.locator('[name=item_id]').isDisabled());
  await page.getByText('取消',{exact:true}).click();
  await page.getByLabel('筛选类型').selectOption('issue');
  await page.getByText('清除筛选').click();
  assert.equal(await page.locator('.queue-row').count(),1);
  for(const width of [320,390,768,1080,1280]){
    await page.setViewportSize({width,height:840});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,width);
  }
  await page.getByRole('link',{name:'返回版本总览'}).click();
  await page.getByRole('heading',{name:'v0.2.0-rc.1'}).waitFor();
  const more=[
    ['工具调用超时','检查取消后的资源释放'],['附件预览','覆盖大图和空文件'],
    ['租户配置缓存','核对过期策略'],['多窗口同步','确认未读计数一致'],
    ['任务状态恢复','模拟服务重启'],['消息引用','核对原文跳转'],
    ['审计日志导出','验证时区与分页'],['会话标题编辑','检查空白输入'],
    ['对象存储重试','验证重复上传'],['长文本折叠','保留代码块格式'],
    ['路由配置校验','检查无效地址提示'],['文件下载','验证中文文件名'],
    ['后台任务清理','确认历史记录保留'],['快捷键冲突','避开输入法组合键'],
    ['模型列表缓存','检查配置刷新'],['搜索结果定位','验证跨页跳转'],
    ['服务健康探针','模拟依赖不可用'],['草稿恢复','验证切换会话后的内容'],
    ['事件流断线续传','检查重复事件'],['侧栏宽度记忆','缩放后保持可读']
  ];
  for(const [i,[title,summary]] of more.entries()){
    const repo=i%2?'OpenAgent.Chat':'OpenAgent';
    await action({action:'add_item',release_id:rid,url:'https://github.com/philfanzhou/'+repo+'/pull/'+(500+i),
      title,summary,lane:i%4===0?'excluded':'pending',head:String(1000000+i).padEnd(40,'a')});
  }
  await page.reload();
  const inventory=page.locator('.changes tbody tr');
  await inventory.last().waitFor();
  assert.equal(await inventory.count(),25);
  for(const width of [320,390,768,1080,1280,1440]){
    await page.setViewportSize({width,height:900});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,width);
  }
  const count=await inventory.evaluateAll(rows=>rows.filter(row=>row.getBoundingClientRect().bottom<=innerHeight).length);
  assert.ok(count>=20);
  console.log('1440 x 900 visible rows:',count);
  await page.screenshot({path:w+'/评审平台-长清单.png'});
  await action({action:'create_release',version:'v0.3.0-rc.1',summary:'切换测试用空版本'});
  await page.reload();await page.getByRole('combobox',{name:'切换待发版本'}).selectOption(String(rid));
  await page.getByRole('heading',{name:'v0.2.0-rc.1'}).waitFor();
  await page.getByRole('link',{name:'进入评审'}).click();assert.match(page.url(),new RegExp('version='+rid));
  await page.getByRole('link',{name:'审核规则',exact:true}).click();await page.getByLabel('审核规则').fill('先确认范围、证据与回退。');
  await page.getByRole('button',{name:'保存规则'}).click();await page.getByRole('status').getByText('规则已保存').waitFor();
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'导航',exact:true}).click();
  await page.getByRole('link',{name:'测试证据',exact:true}).click();
  assert.equal(await page.getByRole('combobox',{name:'切换待发版本'}).inputValue(),String(rid));
  await page.getByLabel('改前改后对比').waitFor();
  await page.getByText('已过期',{exact:true}).first().waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.screenshot({path:w+'/评审平台-手机.png',fullPage:true});
  for(const width of [320,768,1280,1920]){
    await page.setViewportSize({width,height:840});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,width);
  }
  await page.setViewportSize({width:1440,height:900});
  await page.getByRole('link',{name:'用户管理'}).click();
  await page.getByText('新建用户').click();
  await page.getByLabel('用户名').fill('review-team');
  await page.getByLabel('新密码').fill('temporary-test-password');
  await page.getByText('保存',{exact:true}).click();
  await page.getByText('review-team').waitFor();
  await page.getByText('生成 MCP Key').click();
  await page.getByLabel('Agent 名称').fill('nightly-qa');
  await page.getByLabel(/允许创建/).check();
  await page.getByLabel(/允许下载/).check();
  await page.getByText('生成',{exact:true}).click();
  const key=await page.getByLabel('新密钥').inputValue();
  assert.ok(key.startsWith('releasegate_'));
  const requestTools=()=>page.request.post(origin+'/mcp',{headers:{Authorization:'Bearer '+key},data:{jsonrpc:'2.0',id:1,method:'tools/list'}});
  const tools=(await (await requestTools()).json()).result.tools.map(t=>t.name);
  assert.ok(['download_attachment','upload_test_record','get_context','update_release_item'].every(name=>tools.includes(name)));
  await page.getByText('完成',{exact:true}).click();
  await page.reload();
  await page.getByText('nightly-qa').waitFor();
  assert.ok(!(await page.content()).includes(key));
  assert.ok(!(await page.locator('main').innerText()).includes('false'));
  await page.screenshot({path:w+'/评审平台-用户管理.png'});
  await page.getByText('撤销',{exact:true}).click();
  await page.getByText('确认',{exact:true}).click();
  await page.getByText('已撤销').waitFor();
  assert.equal((await requestTools()).status(),401);
  for(const width of [320,768,900,1280]){
    await page.setViewportSize({width,height:840});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,width);
  }
    await page.getByRole('button',{name:'退出',exact:true}).click();
  await page.getByRole('heading',{name:'评审工作区'}).waitFor();
  assert.equal(await page.getByRole('link',{name:'审核规则',exact:true}).count(),0);

  assert.deepEqual(errors,[]);
  console.log('PASS: new routes, authentication, filters, PR details, compare attachments, private access, blocked approvals, version routing, stale evidence, mobile navigation, 5 widths');
 }catch(e){console.error(e);process.exitCode=1;}finally{if(browser)await browser.close();srv.kill();fs.rmSync(tmp,{recursive:true,force:true})}
})();
