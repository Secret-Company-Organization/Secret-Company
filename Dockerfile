FROM nginx:1.27-alpine
COPY index.html /usr/share/nginx/html/index.html
COPY recuperar-senha.html /usr/share/nginx/html/recuperar-senha.html
COPY assets/ /usr/share/nginx/html/assets/
EXPOSE 80
