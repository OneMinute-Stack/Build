import { readFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { validateBatch } from './batch.mjs';
const [input,output,url='http://127.0.0.1:1431/?batch']=process.argv.slice(2);
if(!input||!output)throw new Error('Usage: render.mjs batch.json output-directory [preview-url]');
validateBatch(JSON.parse(await readFile(resolve(input),'utf8')));
await mkdir(resolve(output),{recursive:true});
const script=`
const task=await taskSpace('Build component batch review');
console.log({space:task.spaceId});
const page=task.page('p1');
await page.goto(${JSON.stringify(url)});
await page.setInputFiles('input[aria-label="Batch JSON"]',${JSON.stringify(resolve(input))});
await page.waitForSelector('[data-ready="true"]');
const options=await page.evaluate(()=>[...document.querySelector('select[aria-label="Component"]').options].map(o=>({value:o.value,name:o.textContent})));
const results=[];
for(const option of options)for(const mode of ['light','dark'])for(const width of ['320','640']) {
 await page.selectOption('select[aria-label="Component"]',option.value);
 await page.selectOption('select[aria-label="Appearance"]',mode);
 await page.selectOption('select[aria-label="Container width"]',width);
 await page.waitForFunction(({mode,width})=>document.querySelector('.batch-preview').dataset.mode===mode && document.querySelector('.batch-host').style.width===width+'px',{mode,width});
 await page.evaluate(()=>document.fonts.ready.then(()=>true));
 const filename=option.name.replace(/[^a-zA-Z0-9-]/g,'-')+'-'+mode+'-'+width+'.png';
 const path=${JSON.stringify(resolve(output))}+'/'+filename;
 await page.screenshot({path});
 const geometry=await page.evaluate(()=>{const host=document.querySelector('.batch-host'),root=host.firstElementChild,r=root.getBoundingClientRect();return {width:r.width,height:r.height,containerOverflow:r.width>host.clientWidth+1,layers:root.querySelectorAll('[data-design-node]').length+1};});
 if(!geometry.width||!geometry.height)throw new Error('Empty component render: '+option.name);
 results.push({component:option.name,mode,containerWidth:Number(width),...geometry,screenshot:path});
}
const fs=await import('node:fs/promises');await fs.writeFile(${JSON.stringify(resolve(output,'render-report.json'))},JSON.stringify(results,null,2));
console.log({appearances:results.length,report:${JSON.stringify(resolve(output,'render-report.json'))},space:task.spaceId});
`;
const run=spawnSync('ego-browser',['nodejs'],{input:script,encoding:'utf8',stdio:['pipe','pipe','pipe']});
process.stdout.write(run.stdout??'');process.stderr.write(run.stderr??'');
if(run.error)throw run.error;
process.exitCode=run.status??1;
// Leave the review space open for visual inspection; finish it after reviewing screenshots.
