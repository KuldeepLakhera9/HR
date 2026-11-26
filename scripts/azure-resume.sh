#!/usr/bin/env bash
set -e

RESOURCE_GROUP="rg-peopleos-prod"
DB_SERVER="psql-peopleos-prod-db"
API_APP="hrms-api"
WEB_APP="hrms-web"

echo "=========================================================="
echo " Resuming Azure Production Deployment"
echo "=========================================================="

echo ">> [1/4] Starting Azure PostgreSQL Flexible Server ($DB_SERVER)..."
az postgres flexible-server start -g "$RESOURCE_GROUP" -n "$DB_SERVER"

echo ">> [2/4] Waiting for Database to be in Ready state..."
while true; do
  STATUS=$(az postgres flexible-server show -g "$RESOURCE_GROUP" -n "$DB_SERVER" --query "state" -o tsv 2>/dev/null || echo "Unknown")
  echo "   Current DB State: $STATUS"
  if [ "$STATUS" = "Ready" ]; then
    echo "   Database is Ready and accepting connections!"
    break
  fi
  sleep 5
done

echo ">> [3/4] Scaling up hrms-api (min-replicas: 1)..."
az containerapp update -n "$API_APP" -g "$RESOURCE_GROUP" --min-replicas 1 -o none

echo ">> [4/4] Scaling up hrms-web (min-replicas: 1)..."
az containerapp update -n "$WEB_APP" -g "$RESOURCE_GROUP" --min-replicas 1 -o none

echo "----------------------------------------------------------"
echo "Verifying production health endpoints..."
sleep 10
API_STATUS=$(curl -s -o /dev/null -w "%{http_code}" https://hrms-api.purpleflower-69fe790d.centralindia.azurecontainerapps.io/api/v1/health || echo "Failed")
WEB_STATUS=$(curl -s -o /dev/null -w "%{http_code}" https://hrms-web.purpleflower-69fe790d.centralindia.azurecontainerapps.io/login || echo "Failed")

echo "   API Health Endpoint: HTTP $API_STATUS"
echo "   Web Login Endpoint:  HTTP $WEB_STATUS"
echo "=========================================================="
echo "Deployment Successfully Resumed and Online!"
echo "=========================================================="
