ЗАПУСК (Python 3.9+)
1. Задайте переменную ADMIN_PASSWORD и выполните: python3 server.py
   Linux/macOS: read -rs ADMIN_PASSWORD; export ADMIN_PASSWORD; python3 server.py
2. Сайт http://localhost:8000, панель /admin
Сброс пароля: задайте ADMIN_PASSWORD и запустите python3 server.py reset
На хостинге: VPS с Python, перед ним HTTPS (Caddy или nginx), переменная TRUST_PROXY=1.
data.db и backups содержат персональные данные: закройте доступ, копируйте на другой носитель.
