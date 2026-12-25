FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY skiptrace skiptrace
COPY data data
RUN useradd -m app && mkdir /data && chown app /data
USER app
ENV ST_HOME=/data ST_HOST=0.0.0.0
VOLUME /data
EXPOSE 47831
HEALTHCHECK CMD python -c "import urllib.request as u; u.urlopen('http://127.0.0.1:47831/health', timeout=3)"
CMD ["python", "-m", "skiptrace", "run"]
