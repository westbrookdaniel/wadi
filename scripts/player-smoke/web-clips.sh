# Makes the clips web-formats.mjs plays: test patterns and tones only. Needs a full ffmpeg on a Mac, and about 5 GB for the hour-long one.
# bash scripts/player-smoke/web-clips.sh <empty folder>
set -e
cd "$1"

F="ffmpeg -hide_banner -v error -y"
printf '1\n00:00:00,500 --> 00:01:59,000\nEMBEDDED ENGLISH\n' > s.srt
# speech-free tones: 440 main, 880 japanese, 660 commentary
$F -f lavfi -i sine=440:d=120:r=48000 -f lavfi -i sine=880:d=120:r=48000 -f lavfi -i sine=660:d=120:r=48000 -map 0 -c:a pcm_s16le -ac 2 a440.wav -map 1 -c:a pcm_s16le -ac 2 a880.wav -map 2 -c:a pcm_s16le -ac 2 a660.wav
( $F -f lavfi -i testsrc2=s=640x360:r=24:d=120 -c:v libx264 -threads 2 -preset veryfast -bf 2 -g 96 -pix_fmt yuv420p v264.mp4
  $F -f lavfi -i testsrc2=s=1920x1080:r=24:d=120,noise=alls=12:allf=t -c:v h264_videotoolbox -b:v 8M -g 96 -pix_fmt yuv420p v1080.mp4 ) &
( $F -f lavfi -i testsrc2=s=640x360:r=24:d=120 -c:v hevc_videotoolbox -b:v 2M -g 96 -tag:v hvc1 vhevc.mp4
  $F -f lavfi -i testsrc2=s=640x360:r=24:d=60 -c:v libsvtav1 -preset 12 -svtav1-params lp=2 -g 96 -pix_fmt yuv420p vav1.mp4 ) &
wait
M="-disposition:a:0 default"
$F -i v264.mp4 -i a440.wav -map 0:v -map 1:a -c:v copy -c:a aac -movflags +faststart h264-aac.mp4
$F -i v264.mp4 -i a440.wav -map 0:v -map 1:a -c:v copy -c:a aac h264-aac-tail.mp4
$F -i v264.mp4 -i a440.wav -map 0:v -map 1:a -c:v copy -c:a aac h264-aac.mkv
$F -i v264.mp4 -i a660.wav -i a440.wav -i a880.wav -i s.srt -map 0:v -map 1:a -map 2:a -map 3:a -map 4 -c:v copy -c:a aac -c:s srt -metadata:s:a:0 language=eng -metadata:s:a:0 title="Director commentary" -metadata:s:a:1 language=eng -metadata:s:a:1 title=Main -metadata:s:a:2 language=jpn -metadata:s:s:0 language=eng multi.mkv
$F -i v264.mp4 -i a440.wav -i a880.wav -map 0:v -map 1:a -map 2:a -t 60 -c:v copy -c:a:0 aac -c:a:1 truehd -strict -2 -metadata:s:a:0 language=eng -metadata:s:a:1 language=jpn one-refused.mkv
$F -i v264.mp4 -i a440.wav -i a880.wav -map 0:v -map 1:a -map 2:a -t 60 -c:v copy -c:a:0 truehd -c:a:1 aac -strict -2 -metadata:s:a:0 language=eng -metadata:s:a:1 language=jpn other-language.mkv
for c in ac3 eac3 truehd; do $F -i v264.mp4 -i a440.wav -map 0:v -map 1:a -c:v copy -c:a $c -strict -2 h264-$c.mkv; done
$F -i v264.mp4 -i a440.wav -map 0:v -map 1:a -c:v copy -c:a dca -strict -2 h264-dts.mkv
$F -i v264.mp4 -i a440.wav -map 0:v -map 1:a -c:v copy -c:a eac3 h264-eac3.mp4
$F -i v264.mp4 -i a440.wav -i a440.wav -map 0:v -map 1:a -map 2:a -c:v copy -c:a:0 truehd -c:a:1 ac3 -strict -2 -metadata:s:a:0 language=eng -metadata:s:a:1 language=eng truehd-ac3.mkv
$F -i vhevc.mp4 -i a440.wav -map 0:v -map 1:a -c:v copy -c:a eac3 hevc-eac3.mkv
$F -i vhevc.mp4 -i a440.wav -map 0:v -map 1:a -c:v copy -tag:v hev1 -c:a aac hevc-hev1.mp4
$F -i vav1.mp4 -i a440.wav -map 0:v -map 1:a -shortest -c:v copy -c:a libopus av1-opus.mkv
$F -i v264.mp4 -i a440.wav -map 0:v -map 1:a -c:v copy -c:a aac -hls_time 4 -hls_list_size 0 -f hls hls.m3u8
$F -i v264.mp4 -i a440.wav -map 0:v -map 1:a -c:v copy -c:a aac -f mpegts h264-aac.ts
$F -i v1080.mp4 -i a440.wav -map 0:v -map 1:a -c:v copy -c:a eac3 -b:a 640k p1080-eac3.mkv
$F -i v1080.mp4 -i a440.wav -map 0:v -map 1:a -c:v copy -c:a aac p1080-aac.mkv
$F -i v1080.mp4 -i a440.wav -map 0:v -map 1:a -c:v copy -c:a aac -movflags +faststart p1080-aac.mp4
$F -i v264.mp4 -i a440.wav -t 10 -c:v mpeg4 -c:a mp3 old.avi
$F -stream_loop 29 -i p1080-eac3.mkv -map 0 -c copy -t 3600 long.mkv
# Sound that begins two seconds after the picture.
$F -i v264.mp4 -itsoffset 2 -i a440.wav -map 0:v -map 1:a -c:v copy -c:a eac3 late-sound.mkv
# Six channels with a voice in the centre only, a picture with silence, and one without a sound track.
$F -i v264.mp4 -i a440.wav -filter_complex "[1:a]pan=5.1|FC=c0[a]" -map 0:v -map "[a]" -t 60 -c:v copy -c:a eac3 surround.mkv
$F -i v264.mp4 -f lavfi -i anullsrc=r=48000:cl=stereo -map 0:v -map 1:a -t 60 -c:v copy -c:a aac -movflags +faststart quiet.mp4
$F -i v264.mp4 -map 0:v -t 60 -c:v copy -movflags +faststart no-sound.mp4
rm -f a440.wav a660.wav a880.wav s.srt v264.mp4 v1080.mp4 vhevc.mp4 vav1.mp4
