# Unreleased

## Rendering and responsiveness

- Local Ghostty can now display frames from files. At startup, casty checks whether the terminal can read a test image and uses inline transfer if the file is unreachable, including across SSH.
- Scrolling, typing, clicking and following links now show full-resolution screencast frames during interaction. After two seconds without input, casty captures an exact frame. On a photo-like Retina page in Ghostty, scrolling improved from 5.5 to 20 fps and the median time for casty to handle an incoming click during scrolling fell from 170 to 32 ms.
- Page changes that arrive as motion mode ends now appear without waiting for another keypress or mouse movement.
- Resizing keeps the previous frame visible until the new size is ready. In kitty, a font-size change took about 80 ms to appear, down from 270 ms.
- Local tmux sessions can use file transfer through passthrough. Frames follow the pane position, and copying reaches the outer terminal's clipboard.

## Input and reliability

- Printable ASCII now triggers page keyboard shortcuts. Esc exits fullscreen, and `--mac-option` enables Mac Option shortcuts when running casty over SSH.
- Hint mode labels up to 300 visible targets. The address bar handles emoji widths and preserves URL fragments.
- Ctrl+C can cancel hints or the address bar even while they are opening. Casty warns about unknown modifiers in `keys.json` and ignores those bindings, so a typo such as `cmd+left` leaves the plain Left key available.
- Startup can finish the terminal size check sooner. Camera and microphone capture can recover when ffmpeg exits unexpectedly. The `ws` dependency now requires 8.23.1 or later in the 8.x series.

## Acknowledgments

Thanks to **jjtseng93** for sharing two ideas in the casty fork.

- Detecting whether the terminal can read local image files inspired casty's startup probe. [Original file-transfer detection commit](https://github.com/jjtseng93/casty/commit/afa38566763eca404cc66f8e5eae3333f2c8bb5d)
- Showing a screencast frame while waiting for a sharper image inspired motion mode. Casty uses full-resolution frames during interaction and refines the image after input settles. [Original frame-display commit](https://github.com/jjtseng93/casty/commit/333bdecbb2827098f019a76179e75e71884edae9) and [navigation follow-up](https://github.com/jjtseng93/casty/commit/6a328db5ee927ad0c7ef5b7dcec7fe32665c14ad)
