# Changes of January 2027

These notes explain what has changed in this project, and which faults were found on the way. They go on from [those of December 2026](CHANGES_DECEMBER_2026.md). The [status](../STATUS.md)
says what works today.

**The commands are the same on each system.** A buyer in the folder of a [practice network](PRACTICE_NETWORK.md) needed `NODE_EXTRA_CA_CERTS=tls-cert.pem` in front of its command, and the terminals of Windows do not know this form. The setting now stands in the
file `.env` of the folder. Node.js does not read it there, but a program that opens a wallet of this package now does. A folder of before gets the line at the next start of its network.
For the public testnet, a buyer trusts the certificate that the shop in the same folder uses.

**Every payment failed with the first versions of Node.js 24.** Since 30 December, three questions to our databases used numbered parameters, which Node.js knows from 24.7 on. With an older one, a wallet stopped at each payment with `column index out of range`. Our tests always ran with new versions, so nobody
noticed. The questions are plain again, and one of the jobs now runs with Node.js 24.5. That is the oldest version that our pages promise, because a certificate in `.env` needs it.

**The list of a busy agent stays short.** The [wallet of an agent](AGENT_WALLET.md) gave its model the list of all purchases. After 1,000 purchases, that was 446 kB of text. The model now gets the last 20 of them, up to 100 if it asks, and everything that a seller still owes. It hears
how many there are in all.

**A shop that only said that it sells.** If another program has the port 3000, Express calls the same function as after a good start. So the shops of our pages wrote `Selling` and ended without an error. They now stop with `EADDRINUSE`. The [shop for the tools of a server that exists already](PAID_MCP_TOOLS.md#sell-the-tools-of-a-server-that-exists-already)
also ended if it started before that server. It waits for it now. A game that kills both again and again showed this once on Windows.

**Old sales take little space.** A shop keeps a folder with three files for each payment. To remove old ones, our page had a line for the terminal that looked only at their age. So it also removed what you still owed: the sale was gone from the list of what you have not delivered,
and a buyer who came back for it got nothing. In Windows, the line did something else. [`sales.mjs compact 30`](OFFICIAL_X402_SERVER.md#the-facilitator) now makes one line of each older sale and leaves those alone. All lists stay complete. With 20,000 sales, they took 7 MB in the place of 80, and the
list of them came after 0.1 seconds in the place of 14. The test kills the command again and again, and no sale gets lost or counts twice.

**A page on Windows, line by line.** Every line of [the page for services that exist already](SELL_A_SERVICE.md) ran in Windows PowerShell, each in its own terminal, except one: it had two settings in front of its command. They stand in `.env` now. A shop whose service is away
answered only with the status 503. It now says so in words, and the commands of a buyer and of a seller show them.

**The wallet of an agent on Windows.** Two kinds of lines on [its page](AGENT_WALLET.md) failed in Windows PowerShell. It removes double quotation marks within single ones, so the line that prints the settings for Claude Desktop was no JavaScript any more. And it keeps a `--` for itself if `claude`
comes from npm, so Claude Code refused the wallet. With other quotation marks, the lines are the same on each system, and the wallet bought something there. Six more lines on other pages had faults of this kind. The check of a paid tool now takes its arguments as `about=Zenon`.
A test reads every command of the guides for such things.

**Shops in Python and Go on Windows.** The lines without coins of the pages for [Python](PYTHON_X402_SERVER.md#try-it-without-coins) and [Go](GO_X402_SERVER.md#try-it-without-coins) ran in Windows PowerShell as well. A shop with Flask, one with FastAPI and one in Go each sold a report there,
and nothing had to change. The pages now say that gunicorn does not run on Windows, and that Python has another name there.
