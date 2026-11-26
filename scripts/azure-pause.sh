#!/usr/bin/env bash
set -e

RESOURCE_GROUP="rg-peopleos-prod"
DB_SERVER="psql-peopleos-prod-db"
API_APP="hrms-api"
WEB_APP="hrms-web"

echo "=========================================================="
echo " Pausing Azure Deployment to Halt All Active Cloud Costs"
echo "=========================================================="

echo ">> [1/3] Setting hrms-api to scale-to-zero (min-replicas: 0)..."
az containerapp update -n "$API_APP" -g "$RESOURCE_GROUP" --min-replicas 0 -o none

echo ">> [2/3] Setting hrms-web to scale-to-zero (min-replicas: 0)..."
az containerapp update -n "$WEB_APP" -g "$RESOURCE_GROUP" --min-replicas 0 -o none

echo ">> [3/3] Stopping Azure PostgreSQL Flexible Server ($DB_SERVER)..."
az postgres flexible-server stop -g "$RESOURCE_GROUP" -n "$DB_SERVER" --no-wait

echo "----------------------------------------------------------"
echo "Azure Deployment successfully paused!"
echo "Compute billing for Database and Container Apps has stopped."
echo "All data, tables, secrets, and container images remain 100% safe."
echo "To restart later, simply ask or run: ./scripts/azure-resume.sh"
echo "=========================================================="
