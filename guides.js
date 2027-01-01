// Shared by the storefront and server renderer. Only authored editorial markup belongs here.
export const guides = [
  {
    slug: 'mp3-wav-or-stems',
    title: 'MP3, WAV or stems? What to bring to a recording session',
    description: 'Choose a beat file by the changes your engineer needs to make. One question before you book can save an hour in the studio.',
    body: `
      <h2>What will you want to change?</h2>
      <p>Imagine the first take sounds great, but the guitar covers the last word of every line. Do you want to turn the entire beat down under the vocal, or just move that guitar out of the way? That decision tells you which files to ask for.</p>
      <h2>When a stereo beat works</h2>
      <p>If the balance already feels right, you can record over a single stereo file. Basic includes an MP3. Premium adds a WAV, which is the file I’d bring to a final vocal session. Converting an MP3 to WAV later won’t bring back the sound lost during MP3 compression.</p>
      <h2>When to ask for stems</h2>
      <p>Stems let the engineer adjust separate parts of the beat. A guitar might share a stem with other instruments, so ask how the parts are grouped before booking a session around a particular edit. Unlimited includes stems when that package is available. For a specific split, send a custom request first.</p>
      <p>Try sending this to your engineer before the session. “I want the guitar lower in the verses and the drums out for the first half of the hook. Can you work from a stereo WAV, or should I get separate guitar and drum files?”</p>
      <h2>Before the clock starts</h2>
      <p>Download the files, unzip the stems and check that they play. Import stems at their common start point, including any silence before an instrument comes in. <a href="https://help.ableton.com/hc/en-us/articles/360000843404-Importing-and-exporting-stems">Ableton’s stem guide</a> shows how to keep parts aligned.</p>
      <p><a class="text-link" href="/?page=licenses">Compare the file packages</a></p>`
  },
  {
    slug: 'leased-beat-on-spotify',
    title: 'Can you put a leased beat on Spotify?',
    description: 'Yes, for a finished song under a standard Joel Tracks license. Here’s what to check before you send the release to your distributor.',
    body: `
      <h2>Check what you bought</h2>
      <p>Basic, Premium and Unlimited each let you release one new song worldwide on a nonexclusive basis. Keep the instrumental and stems out of your distribution upload. Other artists can license the same beat. If you negotiated a custom agreement, follow its terms instead.</p>
      <p>Keep your accepted license PDF with your release files. Standard licenses take effect once checkout acceptance is recorded and payment is verified. The ten-year term runs from verified payment.</p>
      <h2>Count streams across platforms</h2>
      <p>Say your single has 72,000 audio streams on Spotify and 24,000 on Apple Music. That’s 96,000 in total. On Basic you have 4,000 left before you hit the 100,000 limit. A clean version of the same track counts toward that same total.</p>
      <p>Premium covers 500,000 audio streams. Unlimited has no audio stream cap. Check the separate limits for videos and downloads in your agreement. <a href="/?page=contacts">Contact Joel Tracks</a> for written permission before you exceed a limit.</p>
      <h2>Prepare your distributor upload</h2>
      <p>Clear any outstanding samples, confirm contributor splits and include “Produced by Joel Tracks” in the credits you control. <a href="https://support.spotify.com/us/artists/article/getting-music-on-spotify/">Spotify explains how distributors deliver music</a>. Send yours the finished master and keep the license handy if they ask for proof of permission.</p>
      <p>Check the optional services before you submit. Don’t enroll shared beat material in automated claims systems. <a href="https://support.google.com/youtube/answer/1311402?hl=en">YouTube’s Content ID guidelines</a> explain why a nonexclusive beat can cause problems for other artists using it.</p>
      <p><a class="text-link" href="/?page=licenses">Compare Joel Tracks licenses</a></p>`
  },
  {
    slug: 'choose-a-beat-for-your-voice',
    title: 'How to choose a beat for your voice',
    description: 'Try the same two lines over two beats. Listen for where you breathe, where the melody lands and which words disappear.',
    body: `
      <h2>Start with the line you want people to remember</h2>
      <p>Pick two lines from your hook. Sing them once without music and notice which word gets the longest note. Keep that word in mind as you listen. A great instrumental can still be the wrong fit if its busiest moment lands on your most important lyric.</p>
      <h2>Test the pocket</h2>
      <p>Open the <a href="/beats/rnb-guitar-beats">R&amp;B guitar collection</a> and favorite two beats with different tempos. Play each one through the first big change. Sing your lines twice, once starting on the downbeat and once coming in just before it.</p>
      <p>Listen to the last syllable. If you have to swallow it to catch the next breath, try leaving a beat of space before the second line. If the lyric only works when you rush, switch tracks and try again.</p>
      <h2>Check your range at a normal volume</h2>
      <p>Turn the beat down until you can hear your natural voice. Sing the highest part of the hook three times, then go straight into the lowest part of the verse. Use the displayed key as a starting point. The actual notes in your melody will tell you whether both parts sit comfortably.</p>
      <h2>Change the groove before rewriting the hook</h2>
      <p>Try the same words over <a href="/beats/afrobeats-guitar-beats">Afrobeats guitar beats</a>. Listen for a guitar phrase that answers your vocal in the gaps. If you can still hear that long note clearly when the drums and melody come back in, save the beat for a second listen tomorrow.</p>
      <p><a class="text-link" href="/beats/soulful-rnb-beats">Try the exercise with soulful R&amp;B beats</a></p>`
  }
];

export function articleHTML(guide) {
  return `<article class="shell page article-page">
    <a class="text-link" href="/?page=blog">← The writing room</a>
    <header class="article-title"><h1>${guide.title}</h1><p>${guide.description}</p></header>
    <div class="article-body">${guide.body}</div>
  </article>`;
}
