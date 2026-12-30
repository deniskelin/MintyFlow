# Общие имена проекта и образов для локальных production-тестов.
: "${MINTYFLOW_TEST_PROJECT:=mintyflow-test}"
export MINTYFLOW_TEST_PROJECT
: "${API_IMAGE:=${MINTYFLOW_TEST_PROJECT}-api}"
: "${WEB_IMAGE:=${MINTYFLOW_TEST_PROJECT}-web}"
: "${MIGRATE_IMAGE:=${MINTYFLOW_TEST_PROJECT}-migrate}"
export API_IMAGE WEB_IMAGE MIGRATE_IMAGE
