# Changes of January 2027

These notes explain what has changed in this project, and which faults were found on the way. They go on from [those of December 2026](CHANGES_DECEMBER_2026.md). The [status](../STATUS.md)
says what works today.

**The commands are the same on each system.** A buyer in the folder of a [practice network](PRACTICE_NETWORK.md) needed `NODE_EXTRA_CA_CERTS=tls-cert.pem` in front of its command, and the terminals of Windows do not know this form. The setting now stands in the
file `.env` of the folder. Node.js does not read it there, but a program that opens a wallet of this package now does. A folder of before gets the line at the next start of its network.
For the public testnet, a buyer trusts the certificate that the shop in the same folder uses.

**A page on Windows, line by line.** Every line of [the page for services that exist already](SELL_A_SERVICE.md) ran in Windows PowerShell, each in its own terminal, except one: it had two settings in front of its command. They stand in `.env` now. A shop whose service is away
answered only with the status 503. It now says so in words, and the commands of a buyer and of a seller show them.

**The wallet of an agent on Windows.** Two kinds of lines on [its page](AGENT_WALLET.md) failed in Windows PowerShell. It removes double quotation marks within single ones, so the line that prints the settings for Claude Desktop was no JavaScript any more. And it keeps a `--` for itself if `claude`
comes from npm, so Claude Code refused the wallet. With other quotation marks, the lines are the same on each system, and the wallet bought something there. Six more lines on other pages had faults of this kind. The check of a paid tool now takes its arguments as `about=Zenon`.
A test reads every command of the guides for such things.

**Shops in Python and Go on Windows.** The lines without coins of the pages for [Python](PYTHON_X402_SERVER.md#try-it-without-coins) and [Go](GO_X402_SERVER.md#try-it-without-coins) ran in Windows PowerShell as well. A shop with Flask, one with FastAPI and one in Go each sold a report there,
and nothing had to change. The pages now say that gunicorn does not run on Windows, and that Python has another name there.
