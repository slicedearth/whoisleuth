# Check a Case against the original file

Someone recorded two mail servers for `example.test`. **Does the original
file support that claim?** Try it with one fictional Case. You can use a
browser or a terminal. Neither route needs a new lookup.

## 1. Find the claim

Open the [mail example](https://www.whoisleuth.com/examples#mail-claim).

![The example marks the two server names, the ZIP download link and the choice of browser or terminal.](assets/mail-claim-lesson.png)

1. Read both names. An **MX record** tells senders which server to try
   when delivering email. Here the claim is about the names, not whether
   either server accepted mail. Select **Reveal the original MX answer**.
   The lower number indicates a preferred server. Do the names still match
   when the list changes order?
2. Select **Open the example ZIP in the gallery**, then **Download example**.
   Keep `synthetic-claim-review.zip` zipped.
3. Choose [the console](#2-check-it-in-the-console) or
   [the terminal](#3-check-it-in-the-terminal). If you try both, use the
   same download.

## 2. Check it in the console

Sign in. Use **Open the package reviewer** in the example or find **Review
evidence package** on Dashboard. Choose the ZIP.

![Case handoff completeness with the number of matching originals above the Open temporary Case review button.](assets/mail-claim-handoff.png)

1. Look for **1 of 1** original file references with matching bytes. That
   confirms the original is present, not that the claim is correct.
2. Select **Open temporary Case review**. This opens a copy without adding a
   Case to your workspace. You don’t need to download the Case JSON.

![Temporary Case review with the MX observation ticked, the original selected and the result below both sets of names.](assets/mail-claim-result.png)

1. Tick **MX hosts**. The saved observation is called a **pin** in the Case.
2. Under **Original to check against**, choose `lookup-evidence.json`.
   A package can contain several files. Select the one that recorded the answer.
3. Select **Check claim**.
4. Read **Reproduced from this copy**. Compare the two lists below it.
   The names can appear in a different order and still match.

You can now [write up the result](#4-write-up-the-result).

## 3. Check it in the terminal

With the [CLI installed](cli.md#installation), open a terminal in the
download folder and run:

```sh
whoisleuth verify-artifact synthetic-claim-review.zip --package --pick-claim
```

Choose **1** for the observation, then **1** for the original. Look for:

```text
Claim check: Reproduced from this copy
```

The CLI leaves the names out of the report. To inspect the two lists,
use the console. **Package verified** on its own tells you about the files,
not whether the selected claim matches them.

## 4. Write up the result

For this example, a useful Case note would be:

> The original Lookup file for 22 August 2026, 00:00 UTC lists both
> mail.example.test and backup.example.test for example.test. That supports
> the saved MX claim. We haven't checked current routing or mail delivery.

For your own Case, include the file, time and the specific fact you checked.
If the recipient needs to repeat the check, [prepare a handoff](application-guide.md#ask-another-analyst-to-reproduce-a-claim).

### If your result is different

| What you see | What to do next |
|---|---|
| The picker doesn't open | Use an interactive terminal, not redirected input. Leave out `--quiet` and `--json`. |
| No original is available | Ask for the original file. A reference to a file isn't a copy of it. |
| The file is for another time or hostname | Pick the corresponding observation. A later answer can't prove what an earlier file contained. |
| The same host and time give a different set of servers | Keep both versions and flag the discrepancy. Don't silently replace the saved claim. |

To answer a different question, **what changed between two dates?**, try
the [worked comparison](cli.md#compare-saved-answers).
