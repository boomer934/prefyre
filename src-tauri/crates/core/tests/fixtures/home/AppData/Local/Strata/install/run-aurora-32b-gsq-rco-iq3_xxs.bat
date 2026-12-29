@echo off
title Strata aurora-32b-GSQ-RCO-IQ3_XXS
cd /d "__ROOT__\AppData\Local\Strata\components\control\0.1.78"
"__ROOT__\AppData\Local\Strata\components\control\0.1.78\python\python.exe" "__ROOT__\AppData\Local\Strata\components\control\0.1.78\serve\server.py" "--engine" "strata" "--config" "__ROOT__\AppData\Local\Strata\install\strata-aurora-32b-gsq-rco-iq3_xxs.json" "--port" "8080" "--open"
if errorlevel 1 pause
