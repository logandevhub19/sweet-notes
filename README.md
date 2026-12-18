# Open When

## First push
Create an empty repo on GitHub, then run this inside this folder:

    git init
    git add .
    git commit -m "first version"
    git branch -M main
    git remote add origin https://github.com/YOUR-USERNAME/open-when.git
    git push -u origin main

In Netlify: Add new project > Import an existing project > GitHub > pick the repo > Deploy.

## Updates
    git add .
    git commit -m "what changed"
    git push

Netlify redeploys on each push.

## Supabase setup
Open `config.js` and paste your Project URL and publishable key (`sb_publishable_...`).
Never paste the `sb_secret_...` key anywhere in this project.
