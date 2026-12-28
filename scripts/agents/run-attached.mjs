// Runs a program for as long as Build holds this input open. A program that waits
// for the browser would otherwise stay behind when Build crashes. What it prints
// goes to Build, and what Build writes goes to the program.
import { spawn } from 'node:child_process';

const [program, ...args] = process.argv.slice(2);
const child = spawn(program, args, { stdio: ['pipe', 'inherit', 'ignore'], windowsHide: true });
child.on('error', () => process.exit(1)).on('exit', code => process.exit(code ?? 1));
child.stdin.on('error', () => { /* It ended. */ });
process.stdin.on('data', data => child.stdin.write(data)).on('close', () => child.kill()).on('error', () => child.kill());
