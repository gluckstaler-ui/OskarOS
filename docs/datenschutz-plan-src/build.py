#!/usr/bin/env python3
"""Builds public/Datenschutz-Plan.html: the refactor page's stylesheet + this article's own body parts."""
import re, sys, pathlib

here = pathlib.Path(__file__).parent  # sources live beside this script
pub = pathlib.Path('/Users/ralphlengler/OskarOS/oskar-prototype/public')
src = (pub / 'refactor-oskar-main-2026-11-22.html').read_text(encoding='utf-8')

m = re.search(r'<style>(.*?)</style>', src, re.S)
css = m.group(1)
# the review-comment styles of the refactor page are not used here
css = re.sub(r'/\* ── COMMENT · JEDI CLAUDE.*?(?=\n/\* ──|\Z)', '', css, flags=re.S)

extra = (here / 'extra.css').read_text(encoding='utf-8')
parts = sorted(here.glob('part-*.html'))
body = '\n'.join(p.read_text(encoding='utf-8') for p in parts)
head = (here / 'head.html').read_text(encoding='utf-8')
tail = (here / 'tail.html').read_text(encoding='utf-8')

out = head.replace('/*CSS*/', css + '\n' + extra) + body + tail
(pub / 'Datenschutz-Plan.html').write_text(out, encoding='utf-8')
print('written', len(out), 'bytes;', len(parts), 'parts')
