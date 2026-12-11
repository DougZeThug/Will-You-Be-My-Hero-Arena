// Code-size and branch metrics (`pnpm metrics`, `--json` for machine output).
// Counts tracked TypeScript/JavaScript per area: code lines (non-blank,
// non-comment), functions, and branch points (if, ternary, case, loops,
// catch, &&, ||, ??, ?.). Vendored files and Godot are excluded.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import ts from 'typescript';

const AREAS = ['app', 'components', 'lib', 'lab', 'review', 'tests', 'scripts'];
const SOURCE = /\.(ts|tsx|mjs|js)$/;
const EXCLUDED = /(^|\/)vendor\/|\.d\.ts$/;
const BRANCH_KINDS = new Set([
  ts.SyntaxKind.IfStatement,
  ts.SyntaxKind.ConditionalExpression,
  ts.SyntaxKind.CaseClause,
  ts.SyntaxKind.ForStatement,
  ts.SyntaxKind.ForInStatement,
  ts.SyntaxKind.ForOfStatement,
  ts.SyntaxKind.WhileStatement,
  ts.SyntaxKind.DoStatement,
  ts.SyntaxKind.CatchClause,
]);
const BRANCH_OPERATORS = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

function codeLines(text) {
  const lines = new Set();
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false);
  scanner.setText(text);
  const lineOf = (pos) => ts.getLineAndCharacterOfPosition(source, pos).line;
  const source = ts.createSourceFile('x.ts', text, ts.ScriptTarget.Latest);
  for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
    const start = lineOf(scanner.getTokenStart());
    const end = lineOf(scanner.getTokenEnd());
    for (let line = start; line <= end; line++) lines.add(line);
  }
  return lines.size;
}

function measure(file) {
  const text = fs.readFileSync(file, 'utf8');
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  let branches = 0;
  let functions = 0;
  const visit = (node) => {
    if (BRANCH_KINDS.has(node.kind)) branches++;
    else if (ts.isBinaryExpression(node) && BRANCH_OPERATORS.has(node.operatorToken.kind)) branches++;
    else if (node.questionDotToken) branches++;
    if (ts.isFunctionLike(node) && 'body' in node && node.body) functions++;
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { files: 1, lines: codeLines(text), functions, branches };
}

const files = execFileSync('git', ['ls-files', ...AREAS], { encoding: 'utf8' })
  .split('\n')
  .filter((f) => SOURCE.test(f) && !EXCLUDED.test(f) && fs.existsSync(f));
const totals = {};
const add = (key, m) => {
  const t = (totals[key] ??= { files: 0, lines: 0, functions: 0, branches: 0 });
  for (const k of Object.keys(t)) t[k] += m[k];
};
for (const file of files) {
  const m = measure(file);
  add(file.split('/')[0], m);
  add('total', m);
}
if (process.argv.includes('--json')) console.log(JSON.stringify(totals, null, 2));
else {
  console.log('area        files   lines  functions  branches');
  for (const [area, t] of Object.entries(totals))
    console.log(
      `${area.padEnd(10)} ${String(t.files).padStart(6)} ${String(t.lines).padStart(7)} ${String(t.functions).padStart(10)} ${String(t.branches).padStart(9)}`,
    );
}
