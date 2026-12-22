// Seven Hundred and Thirty Steps: Crime and Punishment, Part One.
//
// Rules this story keeps (test/ink.mjs and test/fidelity.mjs enforce them):
// - Every narrative sentence is Garnett's, trimmed but never rewritten.
// - The plot never branches. Choices live only in vm_* tunnels, every option
//   carries a `#voice:` tag, and every tunnel returns with ->->.
// - Tags on their own line apply to the line that follows:
//     # chapter: I        chapter title page
//     # image: <plate>    a new plate (story/plates.json) before this line
//     # page              a page break before this line
//     # ambience: <id>    street | tavern | stairs | none
//     # sound: <id>       bell
//     # voice: <id>       this line is a voice passage (idea | conscience | fever | pride)

VAR idea = 0
VAR conscience = 0
VAR fever = 0
VAR pride = 0
VAR last_voice = ""

INCLUDE ch1.ink

-> chapter_one

=== part_end ===
# end
End of the chapter.
-> END
