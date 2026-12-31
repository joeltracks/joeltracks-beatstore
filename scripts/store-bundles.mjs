import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {Script} from 'node:vm';

// Combine adjacent first-party classics only. Preserve vendor/module boundaries,
// the monitor bootstrap before app.js, and each script's shared global scope.
export async function bundleStore(directory){
  const entry=join(directory,'index.html');
  let html=await readFile(entry,'utf8');
  for(const [ext,pattern] of [
    ['css',/(?:<link rel="stylesheet" href="[\w-]+\.css(?:\?[^"]*)?">\s*){2,}/g],
    ['js',/(?:<script defer src="[\w-]+\.js(?:\?[^"]*)?"><\/script>\s*){2,}/g]
  ]){
    for(const [group] of html.matchAll(pattern)){
      const files=[...group.matchAll(/(?:href|src)="([\w.-]+)/g)].map(m=>m[1]);
      const parts=await Promise.all(files.map(file=>readFile(join(directory,file),'utf8')));
      const source=parts.join(ext==='js'?'\n;\n':'\n');
      if(ext==='js')new Script(source);
      const name='store-'+createHash('sha256').update(source).digest('hex').slice(0,16)+'.'+ext;
      await writeFile(join(directory,name),source);
      html=html.replace(group,ext==='js'?'<script defer src="'+name+'"></script>\n':'<link rel="stylesheet" href="'+name+'">\n');
    }
  }
  await writeFile(entry,html);
}
