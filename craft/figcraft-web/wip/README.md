# Patches in progress (not applied by build.sh)

`z-proto-player.patch` — FigCraft's prototype player, Figma-like (WP-INTERACTIVE-PROTOTYPES, Ralph 1 Dec 2026:
player features are Oskar patches only): a Change to plays on its own instance while everything else goes on
(entries, endless loops and hovers at once; drawn per area over the screen), a hover/press that only changes
variants reverts its own instance, smart animate blends gradients. Made against FigCraft e75a954 with the five
patches in `../patches/` applied. It moves into `../patches/` once ported to the current pin and built in the
real (web-release) profile.
