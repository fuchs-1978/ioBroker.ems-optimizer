# Alpha 349 – Gebuchte Abfahrtsladung dreiphasig starten

Plant das EMS für eine gebuchte Abfahrt dreiphasiges Laden im günstigen Tarif ein, kann es die drei Phasen bereits bei ausgeschalteter Wallbox anfordern. Dazu müssen das aktuelle Leistungsbudget und der freie Strom auf L1, L2 und L3 für den dreiphasigen Mindeststrom reichen. Das EMS berücksichtigt dabei auch bereits reservierte Leistung anderer Verbraucher. Reicht eine Hausphase dafür nicht aus, kann die Wallbox auf ihrer Einzelladephase laden, soweit die dortigen Grenzen es zulassen.

Beim EQV entsprechen 3 × 6 A bei 230 V insgesamt 4,14 kW. Beginnt das gebuchte Viertel um 23:15 Uhr, ist die Ladefreigabe bei fünf Minuten Startverzögerung frühestens um 23:20 Uhr möglich. Die Wallbox muss die drei Phasen zuvor bestätigt haben. Die Phasenwahl gilt für den Start einer neuen Ladung mit EMS-geführter Phasenumschaltung.
