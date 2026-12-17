#!/bin/sh
# ใช้: sh tools/bump-version.sh 0.3.2   — เปลี่ยนเลขเวอร์ชันในทุกไฟล์ (กันมือถือใช้ไฟล์เก่าจากแคชปนกับไฟล์ใหม่)
set -e
NEW="$1"; [ -n "$NEW" ] || { echo "usage: $0 <version>"; exit 1; }
OLD=$(sed -n "s/^export const VERSION = '\(.*\)';/\1/p" js/main.js)
grep -rl "v=$OLD" index.html js | xargs sed -i "s/v=$OLD/v=$NEW/g"
sed -i "s/rv-$OLD/rv-$NEW/" sw.js
sed -i "s/^export const VERSION = '$OLD';/export const VERSION = '$NEW';/" js/main.js
echo "$OLD -> $NEW"
