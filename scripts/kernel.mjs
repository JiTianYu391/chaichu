// 把 native/solver.ts 编成 WASM，以 base64 写进 src/sim/kernelWasm.ts。只有改了内核才需要跑：npm run kernel
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'kernel-')), out = join(dir, 'solver.wasm');
try {
  execFileSync('npx', ['--yes', '-p', 'assemblyscript@0.28.21', 'asc', 'native/solver.ts', '-o', out, '--enable', 'simd', '-O3', '--converge', '--runtime', 'stub', '--noAssert'], { stdio: 'inherit' });
  const b = readFileSync(out);
  writeFileSync('src/sim/kernelWasm.ts', `// 由 npm run kernel 从 native/solver.ts 生成，不要手改\nexport const KERNEL = '${b.toString('base64')}';\n`);
  console.log(`src/sim/kernelWasm.ts  ${b.length} 字节`);
} finally { rmSync(dir, { recursive: true, force: true }); }
