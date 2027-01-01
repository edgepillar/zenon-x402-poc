# Changes of January 2027

These notes explain what has changed in this project, and which faults were found on the way. They go on from [those of December 2026](CHANGES_DECEMBER_2026.md). The [status](../STATUS.md)
says what works today.

**The commands are the same on each system.** A buyer in the folder of a [practice network](PRACTICE_NETWORK.md) needed `NODE_EXTRA_CA_CERTS=tls-cert.pem` in front of its command, and the terminals of Windows do not know this form. The setting now stands in the
file `.env` of the folder. Node.js does not read it there, but a program that opens a wallet of this package now does. A folder of before gets the line at the next start of its network.
For the public testnet, a buyer trusts the certificate that the shop in the same folder uses.

**A page on Windows, line by line.** Every line of [the page for services that exist already](SELL_A_SERVICE.md) ran in Windows PowerShell, each in its own terminal, except one: it had two settings in front of its command. They stand in `.env` now. A shop whose service is away
answered only with the status 503. It now says so in words, and the commands of a buyer and of a seller show them.
