// What the reference's samples leave to the game's own page, declared so that samples.mjs can
// type-check them: each page that calls one of these says what it stands for.

// Shows a sentence, or any value an actor sent as a reason, to the player.
declare function say(message: unknown): void;

// Draws what an actor sent the page.
declare function draw(view: jamfox.Value): void;
