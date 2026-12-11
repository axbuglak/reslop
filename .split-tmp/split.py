#!/usr/bin/env python3
"""Split the working tree into per-task states of the mixed files."""
import difflib, re, subprocess

ROOT = '/Users/axbuglak/Desktop/reslop'


def head(path):
    out = subprocess.run(['git', 'show', f'HEAD:{path}'], cwd=ROOT, capture_output=True, text=True, check=True)
    return out.stdout.splitlines(keepends=True)


def work(path):
    return open(f'{ROOT}/{path}', encoding='utf8').read().splitlines(keepends=True)


def ops(path):
    a, b = head(path), work(path)
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    return a, b, list(sm.get_opcodes())


def labels_for(rules, default, text_lines):
    out = []
    for line in text_lines:
        label = default
        for rx, lab in rules:
            if re.search(rx, line):
                label = lab
                break
        out.append(label)
    return out


def build(path, rules, default, k, overrides=None, a_b_ops=None):
    a, b, opcodes = a_b_ops or ops(path)
    overrides = overrides or {}
    res = []
    for n, (tag, i1, i2, j1, j2) in enumerate(opcodes):
        if tag == 'equal':
            res.extend(a[i1:i2])
            continue
        old, new = a[i1:i2], b[j1:j2]
        if n in overrides:
            lab = overrides[n]
            labs = lab if isinstance(lab, list) else [lab] * max(len(new), 1)
        else:
            labs = labels_for(rules, default, new) if new else labels_for(rules, default, old)
        if tag == 'delete':
            res.extend([] if labs[0] <= k else old)
        elif tag == 'insert':
            res.extend(l for l, lab in zip(new, labs) if lab <= k)
        elif labs[0] <= k:
            res.extend(l for l, lab in zip(new, labs) if lab <= k)
        else:
            res.extend(old)
            res.extend(l for l, lab in zip(new[1:], labs[1:]) if lab <= k)
    return ''.join(res)


def show(path, rules, default, overrides=None):
    a, b, opcodes = ops(path)
    overrides = overrides or {}
    for n, (tag, i1, i2, j1, j2) in enumerate(opcodes):
        if tag == 'equal':
            continue
        old, new = a[i1:i2], b[j1:j2]
        lab = overrides.get(n) or labels_for(rules, default, new if new else old)
        sample = (new or old)[0].strip()[:70]
        print(f'{path} #{n} {tag} -{len(old)}+{len(new)} labels={lab} :: {sample}')
