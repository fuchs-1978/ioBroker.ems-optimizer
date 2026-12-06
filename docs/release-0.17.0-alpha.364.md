# Alpha 364 – Blockierten Speicherrichtungswechsel begrenzen

Im Livebetrieb am 6. Dezember 2026 unter Alpha 361 wurde ein zuvor wirksamer Ladeauftrag von etwa 937 W nach einem kurzen Bezugssprung durch einen 23-W-Entladeauftrag ersetzt. Der Kopf bestätigte GS 23 W, meldete elektrisch aber weiterhin 21 W Ladung. Trotz wieder verfügbarem PV-Überschuss blieb die Rückmeldung gegenläufig; der Livepfad wartete länger als die konfigurierte 15-s-Rückmeldefrist. Die alte Ladeleistungsreserve blieb erhalten.

Der Livepfad nutzt jetzt nach der bestehenden Frist den vorhandenen Nullrückgabepfad, sofern der Transport abgeschlossen, GS frisch zugeordnet und die AC-Richtung weiterhin widersprüchlich ist und der direkte Richtungswechsel nicht zugelassen wird. Die Reserve bleibt bis zur frischen bestätigten Nullrückmeldung erhalten; danach wird der aktuelle Bedarf unter unveränderten Freigaben und Schutzgrenzen neu geprüft.

Der Regressionstest bildet die beobachtete 937/23/21-W-Folge ab, erhält die normale Wartezeit und prüft, dass ein Nichtnull-GP nach dem Nullauftrag keine neue Ladung zulässt. Er bestätigt die erneute Zuteilung erst nach der Nullrückgabe. Die reale Wirkung muss nach Installation im natürlichen Betrieb überprüft werden.
